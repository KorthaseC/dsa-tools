/// <reference lib="webworker" />

/**
 * Background removal worker.
 *
 * Runs a segmentation model with Transformers.js entirely in the browser.
 * The image never leaves the device; only the model weights and the ONNX runtime
 * are downloaded once, from our own server, and then served from the browser cache.
 *
 * Backend choice: a worker runs on exactly one backend, picked on its first request. WebGPU (fast,
 * fp16 weights) when the service allows it, the browser is not known to be incompatible and the adapter
 * offers enough storage buffers; otherwise the CPU via WASM (slower, fp32 weights, plain runtime build).
 * If WebGPU fails, the worker answers with 'fallback' and the service replaces it with a fresh CPU
 * worker. The CPU must not run in the same runtime instance: after a WebGPU failure, a CPU session
 * created there still failed inside WebGPU code (seen in Firefox).
 *
 * Protocol: see token-cutout.types.ts.
 */

import { env, pipeline, type BackgroundRemovalPipeline, type ProgressInfo } from '@huggingface/transformers';

import {
  CUTOUT_CPU_RUNTIME,
  CUTOUT_MODEL_HOST,
  CUTOUT_MODELS,
  CUTOUT_RUNTIME_PATH,
  webGpuObstacle,
  type CutoutCpuReason,
  type CutoutDevice,
  type CutoutRequest,
  type CutoutWorkerMessage,
} from './token-cutout.types';

// Models and runtime come from our own server, never from a third party (Hugging Face, jsDelivr).
// The models are fetched as "remote" ones, from mirrored folders below CUTOUT_MODEL_HOST.
env.allowLocalModels = false;
env.remoteHost = new URL(CUTOUT_MODEL_HOST, self.location.origin).href;
env.remotePathTemplate = '{model}/';

// On import, Transformers.js already picked the runtime build that suits this browser for WebGPU and
// pointed it at jsDelivr. The runtime is loaded with the first session, so the place (our own copy) and,
// for the CPU, the plain build are set in useRuntimeFor() once the backend of this worker is known.
const runtime = env.backends.onnx.wasm!;
const gpuRuntime = { ...(runtime.wasmPaths as { mjs: string; wasm: string }) };

/** Points the runtime at our own copy of the build for the given backend. */
function useRuntimeFor(device: CutoutDevice): void {
  const files = device === 'wasm' ? CUTOUT_CPU_RUNTIME : gpuRuntime;
  // The version goes into the address: the browser caches the runtime by address, and after an update
  // the old binary must not meet the new code.
  const ownCopy = (url: string): string => {
    const copy = new URL(CUTOUT_RUNTIME_PATH + url.slice(url.lastIndexOf('/') + 1), self.location.origin);
    copy.searchParams.set('v', env.backends.onnx.versions.web ?? '');
    return copy.href;
  };
  runtime.wasmPaths = { mjs: ownCopy(files.mjs), wasm: ownCopy(files.wasm) };
}

/** Errors of a failed download: an HTTP error as Transformers.js words it, or a network error of fetch (Chrome, Firefox, Safari). */
const DOWNLOAD_FAILED = /Could not locate file|while trying to load file|Failed to fetch|NetworkError|Load failed/i;

/** The backend of this worker, fixed by the first request. */
let device: Promise<CutoutDevice> | null = null;
let loaded: Promise<BackgroundRemovalPipeline> | null = null;

function post(message: CutoutWorkerMessage, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Picks the backend for this worker, points the runtime at the matching build and tells the service why. */
async function chooseDevice(allowWebGpu: boolean): Promise<CutoutDevice> {
  // The service only forbids WebGPU after it failed on this device.
  const cpuReason: CutoutCpuReason | null = allowWebGpu ? await webGpuObstacle() : 'failed';
  const choice: CutoutDevice = cpuReason ? 'wasm' : 'webgpu';
  useRuntimeFor(choice);
  post({ type: 'backend', device: choice, cpuReason });
  return choice;
}

async function createSegmenter(target: CutoutDevice): Promise<BackgroundRemovalPipeline> {
  const model = CUTOUT_MODELS[target];
  // 'background-removal' instead of 'image-segmentation': the latter also probes for a tokenizer,
  // which shows up as a harmless but confusing 404 on tokenizer_config.json in the console.
  return (await pipeline('background-removal', model.id, {
    device: target,
    dtype: model.dtype,
    progress_callback: (info: ProgressInfo) => {
      // 'progress_total' aggregates all files of the model, which gives a single smooth bar.
      if (info.status === 'progress_total') {
        post({ type: 'progress', phase: 'download', progress: info.progress, device: target });
      } else if (info.status === 'done') {
        post({ type: 'progress', phase: 'init', progress: 100, device: target });
      }
    },
  })) as BackgroundRemovalPipeline;
}

/** Returns the loaded pipeline, creating it on first use. */
function getSegmenter(target: CutoutDevice): Promise<BackgroundRemovalPipeline> {
  loaded ??= createSegmenter(target).catch((error) => {
    // Allows a retry on the next request, e.g. after a network hiccup.
    loaded = null;
    throw error;
  });
  return loaded;
}

/** Runs the model and copies the mask (the alpha channel of the cut-out) into a transferable buffer. */
async function runSegmentation(segmenter: BackgroundRemovalPipeline, url: string): Promise<{ data: Uint8Array; width: number; height: number }> {
  // The pipeline returns the image with the mask as alpha channel, resized to the original image size.
  const image = await segmenter(url);
  const data = new Uint8Array(image.width * image.height);
  const channels = image.channels;
  for (let i = 0; i < data.length; i++) {
    data[i] = image.data[i * channels + channels - 1];
  }
  return { data, width: image.width, height: image.height };
}

async function handleCutout(request: CutoutRequest): Promise<void> {
  device ??= chooseDevice(request.allowWebGpu);
  const target = await device;
  const url = URL.createObjectURL(request.image);
  try {
    const segmenter = await getSegmenter(target);
    post({ type: 'progress', phase: 'inference', progress: 0, device: target });
    const mask = await runSegmentation(segmenter, url);
    post({ type: 'result', id: request.id, mask: mask.data, width: mask.width, height: mask.height, device: target }, [mask.data.buffer]);
  } catch (error) {
    // A file that could not be downloaded is no fault of the GPU: the CPU model would fail the same
    // way, and the device must not be marked as unable to run WebGPU.
    if (target !== 'webgpu' || DOWNLOAD_FAILED.test(errorText(error))) {
      throw error;
    }
    // Typical causes: shader limits or bugs of the GPU driver, lost device, missing fp16 support.
    console.warn('[token-cutout] WebGPU failed, switching to CPU:', error);
    post({ type: 'fallback', id: request.id, reason: errorText(error) });
  } finally {
    URL.revokeObjectURL(url);
  }
}

self.addEventListener('message', (event: MessageEvent<CutoutRequest>) => {
  const request = event.data;
  if (request?.type !== 'cutout') {
    return;
  }
  handleCutout(request).catch((error: unknown) => {
    console.error('[token-cutout] Background removal failed:', error);
    post({ type: 'error', id: request.id, message: errorText(error) });
  });
});
