// Downloads the AI models of the token generator's background removal for hosting them ourselves.
//
//   node scripts/fetch-cutout-models.mjs <target folder>
//
// Writes <target>/birefnet-lite-webgpu-v2/… and <target>/birefnet-lite-v2/… (about 300 MB). Upload the
// target folder's content to /var/www/models on the server; see "Self-hosted AI models" in the README.
// Every file is checked against its SHA-256, so the mirror is exactly what was tested. Files that are
// already there and correct are skipped, so an aborted run can be repeated.
//
// Most files come from fixed commits on Hugging Face. The CPU model is the exception: the stock export
// needs more memory than the WebAssembly heap of a browser offers, so it was rewritten once with
// scripts/patch-cutout-model.py and is taken ready-made from our own server. Making a mirror needs no
// Python; only building a new version of that model does. Keep a local copy of it as well: besides the
// server, there is no other source.
//
// The folder names must match CUTOUT_MODELS in src/app/token-generator/token-cutout.types.ts. A changed
// model gets a new folder (…-v3), because the server lets browsers cache these files for good.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Our own builds, served by the live site. */
const OWN_MODELS = 'https://dsa-tools.de/models';

const CONFIG = {
  'config.json': [81, '50acd2d700ee3d5facdcf3aab2312bb586372726dce8bdd5741bdae0ca6eb84f'],
  'preprocessor_config.json': [391, '447d9ccb2c4129ab0ca045fc293e7d79dbc45e293ac1e94818d865db77f65a54'],
};

// Files are listed by their place in the mirror as [size, SHA-256, source]. The source is the same path in
// the Hugging Face repository unless given: another path there, or a full URL for a file built by us.
// `notes` go into SOURCE.txt next to the repository address.
const MODELS = [
  {
    folder: 'birefnet-lite-webgpu-v2',
    // BiRefNet lite with its graph rewritten for WebGPU (weights unchanged), MIT.
    repo: 'jiabins0303/birefnet-lite-1024-webgpu',
    commit: '1ad01cef0f4101a285c5a3e0bd7f15597d93403f',
    files: {
      ...CONFIG,
      'README.md': [8739, 'ba895644ce78d5c08e447590769f8cb88750ee43c8dbcd025185bd48742eed74'],
      // Stored under the default name: with a file name override, Transformers.js still probes for
      // onnx/model.onnx first, which shows up as a 404 in the browser console.
      'onnx/model.onnx': [114834127, '4059896039dfccb0f15b9080ff06d11d90e499449bb045e797055eb8901cf5f4', 'onnx/model_fp16.onnx'],
    },
    notes: ['onnx/model.onnx is onnx/model_fp16.onnx of that repository, renamed.'],
  },
  {
    folder: 'birefnet-lite-v2',
    // The stock ONNX export of BiRefNet lite, MIT, with the model file rewritten for the CPU backend.
    repo: 'onnx-community/BiRefNet_lite-ONNX',
    commit: 'de15b22ba131738a16dff04aab8bdf8dc32e3ac1',
    files: {
      ...CONFIG,
      'README.md': [4286, '95be7ac786fc40352e1405c397767af132e3e44f7eb6b924391bb145a2446542'],
      // Built with `python scripts/patch-cutout-model.py` (onnx 1.23.2) from onnx/model.onnx of the
      // repository (224005088 bytes, SHA-256 5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333).
      'onnx/model.onnx': [181140626, 'cec515c3a2b3dfd38795b63353f1a794abb10ce7a08b724cb5d0bf016a975f27', `${OWN_MODELS}/birefnet-lite-v2/onnx/model.onnx`],
    },
    notes: [
      'onnx/model.onnx is onnx/model.onnx of that repository, rewritten by scripts/patch-cutout-model.py (dsa-tools) for low memory on the CPU; same weights.',
    ],
  },
];

/** The licence of the original model (github.com/ZhengPeng7/BiRefNet); MIT asks for it to travel with every copy. */
const LICENSE = `BiRefNet (https://github.com/ZhengPeng7/BiRefNet), ONNX export from the Hugging Face repository named in SOURCE.txt.

MIT License

Copyright (c) 2024 ZhengPeng

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

async function sha256(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function fetchFile(url, path, [size, expected]) {
  if (existsSync(path) && (await sha256(path)) === expected) {
    console.log(`  ok (already there)  ${path}`);
    return;
  }
  await mkdir(dirname(path), { recursive: true });
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }
  console.log(`  loading ${(size / 1e6).toFixed(1)} MB  ${path}`);
  const part = `${path}.part`;
  await pipeline(Readable.fromWeb(response.body), createWriteStream(part));
  const actual = await sha256(part);
  if (actual !== expected) {
    throw new Error(`${url}: SHA-256 ${actual}, expected ${expected}. The download is kept as ${part}.`);
  }
  await rename(part, path);
}

const target = process.argv[2];
if (!target) {
  console.error('Usage: node scripts/fetch-cutout-models.mjs <target folder>');
  process.exit(1);
}
for (const model of MODELS) {
  const folder = join(resolve(target), model.folder);
  console.log(`${model.folder}  ←  ${model.repo}@${model.commit.slice(0, 7)}`);
  for (const [file, [size, hash, from = file]] of Object.entries(model.files)) {
    const url = from.startsWith('https://') ? from : `https://huggingface.co/${model.repo}/resolve/${model.commit}/${from}`;
    await fetchFile(url, join(folder, file), [size, hash]);
  }
  const source = [`https://huggingface.co/${model.repo}/tree/${model.commit}`, ...model.notes];
  await writeFile(join(folder, 'SOURCE.txt'), source.join('\n') + '\n');
  await writeFile(join(folder, 'LICENSE.txt'), LICENSE);
}
console.log(`Done. Upload the content of ${resolve(target)} to /var/www/models on the server.`);
