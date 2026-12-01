# onnx, numpy and onnxruntime are only installed by whoever builds a model, not for the app; without this
# line every editor with Pylance flags the imports as unresolved.
# pyright: reportMissingImports=false
"""
Builds the CPU model of the token generator's background removal from the stock BiRefNet lite export.

    python scripts/patch-cutout-model.py <stock model.onnx> <patched model.onnx>

Needs the Python package `onnx` (pip install onnx). With `onnxruntime` installed as well, every rewritten
part of the graph is also checked numerically against the original before the file is written.

Nobody runs this to set up or mirror the models: the result is served ready-made from our own server
(see scripts/fetch-cutout-models.mjs). It is kept as the starting point for the next build, e.g. after a
new BiRefNet export. Then: run it (on a new export, adjust the node names and STOCK_SHA256 below), test
the result in the browser, upload it as a new versioned folder (birefnet-lite-v3, ...) and enter its
size and SHA-256 in fetch-cutout-models.mjs and the folder name in CUTOUT_MODELS.

Why: in the browser, the CPU backend of ONNX Runtime runs in WebAssembly, whose heap cannot grow beyond 4 GB
(and on phones far less is available). The stock export (onnx-community/BiRefNet_lite-ONNX) needs much more
for a single 1024x1024 run, so it always ends in "std::bad_alloc". The weights stay untouched; only the way
some steps are computed changes, each time to a mathematically equivalent form:

1. Deformable convolutions. The export spells each of the 20 in the decoder out as GatherND/Mul/Sum
   subgraphs with tensors of up to 784 MB each, several alive at once. ONNX has a native DeformConv operator
   (opset 19) that ONNX Runtime's CPU backend implements without those temporaries. Its im2col buffer
   (channels x kernel x output pixels) is still 822 MB for the 7x7 block at 256x256, so blocks above
   COLUMN_LIMIT are split along the input channels into several DeformConv nodes whose results are added up.
   A convolution is linear in its input channels, and all parts use the same offsets and mask.

2. Wide concatenations before a convolution. The ASPP blocks concatenate five 256-channel branches (320 MB
   at 256x256) only to feed them into one convolution. conv(concat(a, b, ...)) = conv_a(a) + conv_b(b) + ...,
   so each branch gets its slice of the weights right after it is computed and is freed at once.

3. The last decoder step upsamples 96 channels to 1024x1024 (384 MB), concatenates 24 more (480 MB) and
   reduces them to the one mask channel with a 1x1 convolution. Bilinear resizing and a 1x1 convolution
   commute (one mixes pixels, the other channels, both linearly, and the interpolation weights sum to 1), so
   the convolution now runs before the upsampling and only one channel is upsampled.

The input is checked against the SHA-256 of the mirrored stock file, the output is checked structurally.
"""

import hashlib
import re
import sys
from collections import defaultdict
from dataclasses import dataclass, field

import numpy as np
import onnx
from onnx import helper, numpy_helper

STOCK_SHA256 = '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333'
EXPECTED_DEFORM_BLOCKS = 20
TARGET_OPSET = 19  # first opset with DeformConv; the other ops of this graph behave the same in 17 and 19
TARGET_IR_VERSION = 9  # the IR version that goes with opset 19
COLUMN_LIMIT = 128 * 2**20  # largest im2col buffer (bytes) a single DeformConv node may need
CONCAT_LIMIT = 64 * 2**20  # concatenations feeding a convolution above this size (bytes) are split
CHECK_LIMIT = 256 * 2**20  # largest tensor (bytes) of an original subgraph that the numeric check still runs

TAIL_RESIZE = '/decoder/Resize_7'
TAIL_CONCAT = '/decoder/Concat_29'
TAIL_CONV = '/decoder/conv_out1/conv_out1.0/Conv'


@dataclass
class Rewrite:
    """A part of the graph computed differently, with what is needed to apply and to check it."""

    label: str
    inputs: list  # tensors at the border of the rewritten part
    output: str
    replace: dict = field(default_factory=dict)  # node name -> new nodes taking its place
    after: dict = field(default_factory=dict)  # node name (kept) -> new nodes inserted right after it
    removed: set = field(default_factory=set)
    new_initializers: list = field(default_factory=list)
    dropped_initializers: set = field(default_factory=set)
    original_bytes: int = 0  # size of the largest tensor of the original subgraph
    reference: tuple = None  # (nodes, initializers) to compare with when the original subgraph is too large
    deformable: bool = False

    @property
    def new_nodes(self):
        return [n for nodes in list(self.after.values()) + list(self.replace.values()) for n in nodes]


class Graph:
    """Lookup tables over the original graph."""

    def __init__(self, model):
        self.model = model
        self.graph = model.graph
        self.nodes = {n.name: n for n in self.graph.node}
        self.constants = {n.output[0]: numpy_helper.to_array(n.attribute[0].t) for n in self.graph.node if n.op_type == 'Constant'}
        self.initializers = {i.name: i for i in self.graph.initializer}
        self.producer = {o: n for n in self.graph.node for o in n.output}
        self.consumers = defaultdict(list)
        for node in self.graph.node:
            for name in node.input:
                self.consumers[name].append(node.name)
        self.inferred = onnx.shape_inference.infer_shapes(model, data_prop=True)
        self.shapes = {vi.name: [d.dim_value for d in vi.type.tensor_type.shape.dim] for vi in self.inferred.graph.value_info}

    def nbytes(self, name):
        return 4 * int(np.prod(self.shapes[name]))

    def weight(self, name):
        return numpy_helper.to_array(self.initializers[name])


def attributes(node):
    return {a.name: helper.get_attribute_value(a) for a in node.attribute}


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as file:
        for chunk in iter(lambda: file.read(1 << 20), b''):
            digest.update(chunk)
    return digest.hexdigest()


# --- 1. Deformable convolutions -------------------------------------------------------------------------


def single_value(array):
    values = np.unique(array)
    if values.size != 1:
        raise ValueError(f'expected a constant step, got {values[:5]}')
    return int(round(float(values[0])))


def derive_geometry(base, pad, kernel):
    """
    Recovers stride, dilation and padding from the sampling grid the exporter baked into the graph.
    `base` has the shape [1, offset_group, kH*kW, 2 (y, x), oH, oW] and holds the sampling positions without
    offsets, in coordinates of the input padded by `pad`. Per axis: position = o*stride + k*dilation - p + pad.
    """
    k_h, k_w = kernel
    grid = base[0, 0].reshape(k_h, k_w, 2, base.shape[-2], base.shape[-1])
    out_h, out_w = grid.shape[-2:]
    stride_y = single_value(np.diff(grid[:, :, 0], axis=-2)) if out_h > 1 else 1
    stride_x = single_value(np.diff(grid[:, :, 1], axis=-1)) if out_w > 1 else 1
    dil_y = single_value(np.diff(grid[:, :, 0], axis=0)) if k_h > 1 else 1
    dil_x = single_value(np.diff(grid[:, :, 1], axis=1)) if k_w > 1 else 1
    pad_y = pad - int(round(float(grid[0, 0, 0, 0, 0])))
    pad_x = pad - int(round(float(grid[0, 0, 1, 0, 0])))
    # The whole grid must follow the formula, otherwise the block is something else.
    oy = np.arange(out_h)[None, None, :, None]
    ox = np.arange(out_w)[None, None, None, :]
    ky = np.arange(k_h)[:, None, None, None]
    kx = np.arange(k_w)[None, :, None, None]
    expected_y = np.broadcast_to(oy * stride_y + ky * dil_y - pad_y + pad, grid[:, :, 0].shape)
    expected_x = np.broadcast_to(ox * stride_x + kx * dil_x - pad_x + pad, grid[:, :, 1].shape)
    if not (np.allclose(grid[:, :, 0], expected_y) and np.allclose(grid[:, :, 1], expected_x)):
        raise ValueError('sampling grid does not match a regular convolution')
    return [stride_y, stride_x], [dil_y, dil_x], [pad_y, pad_x]


def deform_conv_nodes(prefix, name, x, offset, mask, output, weight, bias, attrs, chunks):
    """DeformConv over `x`, split into `chunks` parts along the input channels and added up."""
    initializers = [numpy_helper.from_array(bias, name + '.bias')]
    if chunks == 1:
        initializers.append(numpy_helper.from_array(weight, name + '.weight'))
        node = helper.make_node('DeformConv', [x, name + '.weight', offset, name + '.bias', mask], [output], name=prefix + '/DeformConv', **attrs)
        return [node], initializers

    nodes = []
    step = weight.shape[1] // chunks
    initializers.append(numpy_helper.from_array(np.array([1], np.int64), name + '.axes'))
    total = None
    for index in range(chunks):
        start, end = index * step, (index + 1) * step
        tag = f'{name}.part{index}'
        initializers += [
            numpy_helper.from_array(np.array([start], np.int64), tag + '.start'),
            numpy_helper.from_array(np.array([end], np.int64), tag + '.end'),
            numpy_helper.from_array(np.ascontiguousarray(weight[:, start:end]), tag + '.weight'),
        ]
        node_prefix = f'{prefix}/DeformConv_{index}'
        nodes.append(helper.make_node('Slice', [x, tag + '.start', tag + '.end', name + '.axes'], [node_prefix + '/input'], name=node_prefix + '/Slice'))
        # The bias is added once, with the first part.
        inputs = [node_prefix + '/input', tag + '.weight', offset, name + '.bias' if index == 0 else '', mask]
        nodes.append(helper.make_node('DeformConv', inputs, [node_prefix + '/output'], name=node_prefix, **attrs))
        if total is None:
            total = node_prefix + '/output'
            continue
        # Adding up right after each part keeps only the running sum and one part result alive.
        summed = output if index == chunks - 1 else node_prefix + '/sum'
        nodes.append(helper.make_node('Add', [total, node_prefix + '/output'], [summed], name=node_prefix + '/Add'))
        total = summed
    return nodes, initializers


def deform_rewrites(g):
    """Finds every spelled-out deformable convolution (module path .../atrous_conv) and replaces it."""
    groups = defaultdict(list)
    for node in g.graph.node:
        match = re.match(r'(.*/atrous_conv)/', node.name)
        if match:
            groups[match.group(1)].append(node)
    groups = {p: nodes for p, nodes in groups.items() if any(n.op_type == 'GatherND' for n in nodes)}
    if len(groups) != EXPECTED_DEFORM_BLOCKS:
        raise SystemExit(f'found {len(groups)} spelled-out deformable convolutions, expected {EXPECTED_DEFORM_BLOCKS}')
    return [deform_rewrite(g, prefix, nodes) for prefix, nodes in groups.items()]


def deform_rewrite(g, prefix, nodes):
    by_name = {node.name[len(prefix) + 1:]: node for node in nodes}
    offset_conv, modulator_conv = by_name['offset_conv/Conv'], by_name['modulator_conv/Conv']
    pad_node, add_grid, conv, add_bias = by_name['Pad'], by_name['Add'], by_name['Conv'], by_name['Add_3']
    sigmoid, mask_node = by_name['Sigmoid'], by_name['Mul']

    x = offset_conv.input[0]
    if pad_node.input[0] != x or modulator_conv.input[0] != x:
        raise ValueError(f'{prefix}: offset, modulator and sampling read different inputs')
    if sigmoid.output[0] not in mask_node.input or not np.isclose(g.constants.get(mask_node.input[1], 0), 2.0):
        raise ValueError(f'{prefix}: modulation mask is not 2 * sigmoid(...)')
    pads = g.constants[pad_node.input[1]]
    if not (pads[2] == pads[3] == pads[6] == pads[7]) or pads[[0, 1, 4, 5]].any():
        raise ValueError(f'{prefix}: unexpected Pad {pads.tolist()}')
    weight = g.weight(conv.input[1])
    kernel = list(weight.shape[2:])
    if list(attributes(conv).get('strides', [])) != kernel or len(conv.input) > 2:
        raise ValueError(f'{prefix}: final Conv is not the column trick of the exporter')
    base = next(g.constants[i] for i in add_grid.input if i in g.constants)
    strides, dilations, conv_pads = derive_geometry(base, int(pads[2]), kernel)
    bias = next(g.constants[i] for i in add_bias.input if i in g.constants).reshape(-1).astype(np.float32)
    if bias.shape[0] != weight.shape[0]:
        raise ValueError(f'{prefix}: bias does not fit the weight')

    # Offset and mask computation stay, together with the constants they read.
    kept = {n.name for n in (offset_conv, modulator_conv, sigmoid, mask_node)}
    kept_inputs = {i for n in nodes if n.name in kept for i in n.input}
    kept |= {n.name for n in nodes if n.op_type == 'Constant' and n.output[0] in kept_inputs}
    removed = {n.name for n in nodes if n.name not in kept}
    for node in nodes:
        if node.name in removed and node is not add_bias:
            for output in node.output:
                if any(c not in removed for c in g.consumers[output]):
                    raise ValueError(f'{prefix}: {output} is still needed outside the block')

    attrs = dict(dilations=dilations, group=1, kernel_shape=kernel, offset_group=int(base.shape[1]), pads=conv_pads + conv_pads, strides=strides)
    out_pixels = int(np.prod(base.shape[-2:]))
    column_bytes = 4 * weight.shape[1] * int(np.prod(kernel)) * out_pixels
    chunks = next(c for c in range(1, weight.shape[1] + 1) if weight.shape[1] % c == 0 and column_bytes / c <= COLUMN_LIMIT)
    name = prefix.strip('/').replace('/', '.') + '.deform_conv'
    args = (prefix, name, x, offset_conv.output[0], mask_node.output[0], add_bias.output[0], weight, bias, attrs)
    new_nodes, new_initializers = deform_conv_nodes(*args, chunks)
    return Rewrite(
        label=f'{prefix} ({chunks} part{"s" if chunks > 1 else ""})',
        inputs=[x, offset_conv.output[0], mask_node.output[0]],
        output=add_bias.output[0],
        replace={add_bias.name: new_nodes},
        removed=removed - {add_bias.name},
        new_initializers=new_initializers,
        dropped_initializers={conv.input[1]},
        original_bytes=column_bytes,
        reference=deform_conv_nodes(*args, 1) if chunks > 1 else None,
        deformable=True,
    )


# --- 2. Wide concatenations feeding a convolution -------------------------------------------------------


def concat_conv_rewrites(g):
    """Splits convolutions over large channel concatenations into one convolution per concatenated part."""
    rewrites = []
    for concat in g.graph.node:
        # The last decoder step has its own, better rewrite (see tail_rewrite).
        if concat.op_type != 'Concat' or attributes(concat).get('axis') != 1 or concat.name == TAIL_CONCAT:
            continue
        users = g.consumers[concat.output[0]]
        if len(users) != 1 or g.nodes[users[0]].op_type != 'Conv' or g.nbytes(concat.output[0]) < CONCAT_LIMIT:
            continue
        conv = g.nodes[users[0]]
        conv_attrs = attributes(conv)
        if conv_attrs.get('group', 1) != 1 or conv.input[0] != concat.output[0]:
            continue
        if any(g.consumers[part] != [concat.name] or part not in g.producer for part in concat.input):
            continue
        rewrites.append(concat_conv_rewrite(g, concat, conv, conv_attrs))
    return rewrites


def concat_conv_rewrite(g, concat, conv, conv_attrs):
    weight = g.weight(conv.input[1])
    name = conv.name.strip('/').replace('/', '.') + '.split'
    after, results, new_initializers = {}, [], []
    start = 0
    for index, part in enumerate(concat.input):
        channels = g.shapes[part][1]
        tag = f'{name}.part{index}'
        new_initializers.append(numpy_helper.from_array(np.ascontiguousarray(weight[:, start:start + channels]), tag + '.weight'))
        start += channels
        inputs = [part, tag + '.weight'] + (list(conv.input[2:3]) if index == 0 else [])
        result = f'{conv.name}_part{index}/output'
        node = helper.make_node('Conv', inputs, [result], name=f'{conv.name}_part{index}', **conv_attrs)
        # Right after the part is computed, so the wide tensor can be freed before the next branch runs.
        after.setdefault(g.producer[part].name, []).append(node)
        results.append(result)
    if start != weight.shape[1]:
        raise ValueError(f'{conv.name}: concatenated channels do not match the weight')
    adds, total = [], results[0]
    for index, result in enumerate(results[1:], start=1):
        summed = conv.output[0] if index == len(results) - 1 else f'{conv.name}_sum{index}'
        adds.append(helper.make_node('Add', [total, result], [summed], name=f'{conv.name}_add{index}'))
        total = summed
    return Rewrite(
        label=f'{conv.name} over {len(results)} concatenated parts',
        inputs=list(concat.input),
        output=conv.output[0],
        replace={conv.name: adds},
        after=after,
        removed={concat.name},
        new_initializers=new_initializers,
        dropped_initializers={conv.input[1]},
        original_bytes=g.nbytes(concat.output[0]),
    )


# --- 3. The last decoder step ----------------------------------------------------------------------------


def tail_rewrite(g):
    """Runs the final 1x1 convolution before the upsampling to 1024x1024 instead of after it."""
    resize, concat, conv = g.nodes[TAIL_RESIZE], g.nodes[TAIL_CONCAT], g.nodes[TAIL_CONV]
    resize_attrs, conv_attrs = attributes(resize), attributes(conv)
    if resize_attrs.get('mode') != b'linear' or attributes(concat).get('axis') != 1 or conv_attrs.get('kernel_shape') != [1, 1]:
        raise ValueError('the last decoder step does not have the expected form')
    if list(concat.input[:1]) != [resize.output[0]] or len(concat.input) != 2 or conv.input[0] != concat.output[0]:
        raise ValueError('the last decoder step is wired differently than expected')
    if g.consumers[resize.output[0]] != [concat.name] or g.consumers[concat.output[0]] != [conv.name]:
        raise ValueError('intermediate tensors of the last decoder step are used elsewhere')
    if g.graph.input[0].type.tensor_type.shape.dim[0].dim_value != 1:
        raise ValueError('expected a fixed batch size of 1')
    # The size input of the Resize is Concat(Slice(Shape(x), 0, 2), [H, W]); those helper nodes go as well.
    sizes_node = g.producer[resize.input[3]]
    slice_node = g.producer[sizes_node.input[0]]
    shape_node = g.producer[slice_node.input[0]]
    if any(len(g.consumers[n.output[0]]) != 1 for n in (sizes_node, slice_node, shape_node)):
        raise ValueError('the size computation of the last Resize is shared')
    full_size = next(g.constants[i] for i in sizes_node.input if i in g.constants).astype(np.int64)

    low_res, patches = resize.input[0], concat.input[1]
    weight = g.weight(conv.input[1])
    low_channels = g.shapes[low_res][1]
    if weight.shape[0] != 1 or weight.shape[1] != low_channels + g.shapes[patches][1]:
        raise ValueError('the final convolution does not fit the concatenated channels')
    name = 'decoder.conv_out1.split'
    new_initializers = [
        numpy_helper.from_array(np.ascontiguousarray(weight[:, :low_channels]), name + '.low_res.weight'),
        numpy_helper.from_array(np.ascontiguousarray(weight[:, low_channels:]), name + '.patches.weight'),
        numpy_helper.from_array(np.concatenate([[1, 1], full_size]).astype(np.int64), name + '.sizes'),
    ]
    early = [
        helper.make_node('Conv', [low_res, name + '.low_res.weight'] + list(conv.input[2:3]), ['/decoder/conv_out1/low_res/output'], name='/decoder/conv_out1/low_res/Conv', **conv_attrs),
        helper.make_node('Resize', ['/decoder/conv_out1/low_res/output', '', '', name + '.sizes'], ['/decoder/conv_out1/upsampled'], name='/decoder/conv_out1/Resize', **resize_attrs),
    ]
    late = [
        helper.make_node('Conv', [patches, name + '.patches.weight'], ['/decoder/conv_out1/patches/output'], name='/decoder/conv_out1/patches/Conv', **conv_attrs),
        helper.make_node('Add', ['/decoder/conv_out1/upsampled', '/decoder/conv_out1/patches/output'], [conv.output[0]], name='/decoder/conv_out1/Add'),
    ]
    return Rewrite(
        label='last decoder step (1x1 conv before upsampling)',
        inputs=[low_res, patches],
        output=conv.output[0],
        # The small conv runs where the large upsampling was, so its 96-channel input is freed early.
        replace={resize.name: early, conv.name: late},
        removed={concat.name, sizes_node.name, slice_node.name, shape_node.name},
        new_initializers=new_initializers,
        dropped_initializers={conv.input[1]},
        original_bytes=g.nbytes(concat.output[0]),
    )


# --- Checks and assembly ---------------------------------------------------------------------------------


def small_model(nodes, initializers, inputs, output, shapes):
    graph = helper.make_graph(
        nodes,
        'check',
        [helper.make_tensor_value_info(n, onnx.TensorProto.FLOAT, shapes[n]) for n in inputs],
        [helper.make_tensor_value_info(output, onnx.TensorProto.FLOAT, None)],
        initializers,
    )
    return helper.make_model(graph, opset_imports=[helper.make_opsetid('', TARGET_OPSET)], ir_version=TARGET_IR_VERSION)


def needed_initializers(g, nodes, own):
    """The original initializers the given nodes read, besides their own new ones."""
    names = {i.name for i in own}
    needed = {i for n in nodes for i in n.input if i in g.initializers and i not in names}
    return [g.initializers[i] for i in sorted(needed)]


def verify_numerically(g, rewrites):
    """
    Runs every rewritten part against the original subgraph with random data (needs onnxruntime). The 7x7
    deformable block at 256x256 needs several GB in its spelled-out form; for it, the split version is
    compared with a single DeformConv instead, whose equivalence the other blocks of the same pattern show.
    """
    try:
        import onnxruntime as ort
    except ImportError:
        print('onnxruntime is not installed, numeric check skipped')
        return
    from onnx.utils import Extractor

    extractor = Extractor(g.inferred)
    rng = np.random.default_rng(0)
    options = ort.SessionOptions()
    options.enable_cpu_mem_arena = False

    def run(nodes_or_model, feeds):
        session = ort.InferenceSession(nodes_or_model.SerializeToString(), options, providers=['CPUExecutionProvider'])
        return session.run(None, feeds)[0]

    def model_of(nodes, own, rewrite):
        return small_model(nodes, own + needed_initializers(g, nodes, own), rewrite.inputs, rewrite.output, g.shapes)

    for rewrite in rewrites:
        feeds = {name: rng.standard_normal(g.shapes[name], dtype=np.float32) for name in rewrite.inputs}
        if rewrite.deformable:
            # Offsets of several pixels also reach outside the image, where both forms must sample zeros;
            # the mask is 2 * sigmoid, so it lies in [0, 2].
            x, offset, mask = rewrite.inputs
            feeds[offset] = rng.uniform(-6, 6, g.shapes[offset]).astype(np.float32)
            feeds[mask] = rng.uniform(0, 2, g.shapes[mask]).astype(np.float32)
        if rewrite.original_bytes <= CHECK_LIMIT or rewrite.reference is None:
            reference = run(extractor.extract_model(rewrite.inputs, [rewrite.output]), feeds)
            against = 'original'
        else:
            reference = run(model_of(*rewrite.reference, rewrite), feeds)
            against = 'single DeformConv'
        result = run(model_of(rewrite.new_nodes, rewrite.new_initializers, rewrite), feeds)
        error = float(np.abs(result - reference).max())
        scale = float(np.abs(reference).max())
        print(f'  {rewrite.label}: max deviation {error:.1e} from the {against} (values up to {scale:.1f})')
        if error > 1e-3 * max(scale, 1.0):
            raise ValueError(f'{rewrite.label} differs from the {against}')


def apply(g, rewrites):
    replace, after, removed = {}, {}, set()
    for rewrite in rewrites:
        for table, entries in ((replace, rewrite.replace), (after, rewrite.after)):
            for name, nodes in entries.items():
                table.setdefault(name, []).extend(nodes)
        removed |= rewrite.removed
        g.graph.initializer.extend(rewrite.new_initializers)
    overlap = (set(after) & (removed | set(replace))) | (removed & set(replace))
    if overlap:
        raise ValueError(f'rewrites overlap at {sorted(overlap)}')

    new_nodes = []
    for node in g.graph.node:
        if node.name in replace:
            new_nodes.extend(replace[node.name])
        elif node.name not in removed:
            new_nodes.append(node)
            new_nodes.extend(after.get(node.name, []))
    # Constants that only fed removed nodes are left without a consumer.
    used = {i for n in new_nodes for i in n.input} | {o.name for o in g.graph.output}
    new_nodes = [n for n in new_nodes if n.op_type != 'Constant' or n.output[0] in used]
    del g.graph.node[:]
    g.graph.node.extend(new_nodes)

    # Weights now held in split form, and those of removed nodes, are dropped.
    used = {i for n in new_nodes for i in n.input}
    kept = [i for i in g.graph.initializer if i.name in used]
    del g.graph.initializer[:]
    g.graph.initializer.extend(kept)

    for opset in g.model.opset_import:
        if opset.domain in ('', 'ai.onnx'):
            opset.version = TARGET_OPSET
    g.model.ir_version = max(g.model.ir_version, TARGET_IR_VERSION)
    # Value infos of removed tensors would only confuse later tools.
    alive = {o for n in new_nodes for o in n.output}
    kept_infos = [vi for vi in g.graph.value_info if vi.name in alive]
    del g.graph.value_info[:]
    g.graph.value_info.extend(kept_infos)
    g.model.doc_string = 'BiRefNet lite, rewritten for low memory on the CPU (scripts/patch-cutout-model.py)'


def main(source, target):
    if sha256(source) != STOCK_SHA256:
        raise SystemExit(f'{source} is not the expected stock model (SHA-256 mismatch)')
    g = Graph(onnx.load(source))

    deform = deform_rewrites(g)
    rewrites = deform + concat_conv_rewrites(g) + [tail_rewrite(g)]
    # Checked before the graph is rewritten, so the original subgraphs are still there.
    verify_numerically(g, rewrites)
    apply(g, rewrites)

    onnx.checker.check_model(g.model)
    left = sum(1 for n in g.graph.node if n.op_type == 'GatherND')
    count = sum(1 for n in g.graph.node if n.op_type == 'DeformConv')
    expected = sum(sum(1 for n in r.new_nodes if n.op_type == 'DeformConv') for r in deform)
    if left or count != expected:
        raise SystemExit(f'unexpected result: {count} DeformConv instead of {expected}, {left} GatherND left')
    onnx.save(g.model, target)
    print(f'{target}: {len(rewrites)} parts rewritten, {len(g.graph.node)} nodes')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('Usage: python scripts/patch-cutout-model.py <stock model.onnx> <patched model.onnx>')
    main(sys.argv[1], sys.argv[2])
