// Downloads the AI models of the token generator's background removal for hosting them ourselves.
//
//   node scripts/fetch-cutout-models.mjs <target folder>
//
// Writes <target>/birefnet-lite-webgpu-v1/… and <target>/birefnet-lite-v1/… (about 340 MB). Upload the
// target folder's content to /var/www/models on the server; see "KI-Modelle selbst hosten" in the README.
// Every file is taken from a fixed commit and checked against its SHA-256, so the mirror is exactly what
// was tested. Files that are already there and correct are skipped, so an aborted run can be repeated.
//
// The folder names must match CUTOUT_MODELS in src/app/token-generator/token-cutout.types.ts. A changed
// model gets a new folder (…-v2), because the server lets browsers cache these files for good.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const CONFIG = {
  'config.json': [81, '50acd2d700ee3d5facdcf3aab2312bb586372726dce8bdd5741bdae0ca6eb84f'],
  'preprocessor_config.json': [391, '447d9ccb2c4129ab0ca045fc293e7d79dbc45e293ac1e94818d865db77f65a54'],
};

const MODELS = [
  {
    folder: 'birefnet-lite-webgpu-v1',
    // BiRefNet lite with its graph rewritten for WebGPU (weights unchanged), MIT.
    repo: 'jiabins0303/birefnet-lite-1024-webgpu',
    commit: '1ad01cef0f4101a285c5a3e0bd7f15597d93403f',
    files: {
      ...CONFIG,
      'README.md': [8739, 'ba895644ce78d5c08e447590769f8cb88750ee43c8dbcd025185bd48742eed74'],
      'onnx/model_fp16.onnx': [114834127, '4059896039dfccb0f15b9080ff06d11d90e499449bb045e797055eb8901cf5f4'],
    },
  },
  {
    folder: 'birefnet-lite-v1',
    // The stock ONNX export of BiRefNet lite, for the CPU, MIT.
    repo: 'onnx-community/BiRefNet_lite-ONNX',
    commit: 'de15b22ba131738a16dff04aab8bdf8dc32e3ac1',
    files: {
      ...CONFIG,
      'README.md': [4286, '95be7ac786fc40352e1405c397767af132e3e44f7eb6b924391bb145a2446542'],
      'onnx/model.onnx': [224005088, '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333'],
    },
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
  for (const [file, check] of Object.entries(model.files)) {
    await fetchFile(`https://huggingface.co/${model.repo}/resolve/${model.commit}/${file}`, join(folder, file), check);
  }
  await writeFile(join(folder, 'LICENSE.txt'), LICENSE);
  await writeFile(join(folder, 'SOURCE.txt'), `https://huggingface.co/${model.repo}/tree/${model.commit}\n`);
}
console.log(`Done. Upload the content of ${resolve(target)} to /var/www/models on the server.`);
