/// <reference lib="webworker" />

/**
 * Background removal worker.
 *
 * Runs a segmentation model with Transformers.js entirely in the browser.
 * The image never leaves the device; only the model weights and the ONNX runtime
 * are downloaded once, from our own server, and then served from the browser cache.
 *
 * Backend choice: WebGPU (fast, fp16 weights) when the adapter offers enough
 * storage buffers, otherwise the CPU via WASM (slower, fp32 weights). If WebGPU fails while
 * loading or running, the worker switches to the CPU and retries once.
 *
 * Protocol: see token-cutout.types.ts.
 */

import { env, pipeline, type ImageSegmentationPipeline, type ProgressInfo } from '@huggingface/transformers';

import {
  CUTOUT_MIN_STORAGE_BUFFERS,
  CUTOUT_MODEL_HOST,
  CUTOUT_MODELS,
  CUTOUT_RUNTIME_PATH,
  type CutoutDevice,
  type CutoutRequest,
  type CutoutWorkerMessage,
} from './token-cutout.types';

// Models and runtime come from our own server, never from a third party (Hugging Face, jsDelivr).
// The models are fetched as "remote" ones, from mirrored folders below CUTOUT_MODEL_HOST.
env.allowLocalModels = false;
env.remoteHost = new URL(CUTOUT_MODEL_HOST, self.location.origin).href;
env.remotePathTemplate = '{model}/';
// On import, Transformers.js already picked the runtime build that suits this browser and pointed it at
// jsDelivr. The same files are served by us, so only the place changes and the choice stays its own.
// The version goes into the address: the browser caches the runtime by address, and after an update the
// old binary must not meet the new code.
const runtime = env.backends.onnx.wasm!;
const runtimeFiles = runtime.wasmPaths as { mjs: string; wasm: string };
const ownCopy = (url: string): string => {
  const copy = new URL(CUTOUT_RUNTIME_PATH + url.slice(url.lastIndexOf('/') + 1), self.location.origin);
  copy.searchParams.set('v', env.backends.onnx.versions.web ?? '');
  return copy.href;
};
runtime.wasmPaths = { mjs: ownCopy(runtimeFiles.mjs), wasm: ownCopy(runtimeFiles.wasm) };

interface LoadedSegmenter {
  segmenter: ImageSegmentationPipeline;
  device: CutoutDevice;
}

/** Errors of a failed download: an HTTP error as Transformers.js words it, or a network error of fetch (Chrome, Firefox, Safari). */
const DOWNLOAD_FAILED = /Could not locate file|while trying to load file|Failed to fetch|NetworkError|Load failed/i;

let loaded: Promise<LoadedSegmenter> | null = null;
let loadedDevice: CutoutDevice | null = null;

function post(message: CutoutWorkerMessage, transfer: Transferable[] = []): void {
  self.postMessage(message, { transfer });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Checks whether WebGPU exists and the adapter offers enough storage buffers for the model.
 * `navigator.gpu` alone is not enough: some GPUs expose WebGPU but with too low limits.
 */
async function canUseWebGpu(): Promise<boolean> {
  type Adapter = { limits: { maxStorageBuffersPerShaderStage: number } };
  const gpu = (navigator as WorkerNavigator & { gpu?: { requestAdapter(options?: object): Promise<Adapter | null> } }).gpu;
  if (!gpu) {
    return false;
  }
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    return !!adapter && adapter.limits.maxStorageBuffersPerShaderStage >= CUTOUT_MIN_STORAGE_BUFFERS;
  } catch {
    return false;
  }
}

async function createSegmenter(device: CutoutDevice): Promise<LoadedSegmenter> {
  const model = CUTOUT_MODELS[device];
  const segmenter = (await pipeline('image-segmentation', model.id, {
    device,
    dtype: model.dtype,
    ...(model.fileName ? { model_file_name: model.fileName } : {}),
    progress_callback: (info: ProgressInfo) => {
      // 'progress_total' aggregates all files of the model, which gives a single smooth bar.
      if (info.status === 'progress_total') {
        post({ type: 'progress', phase: 'download', progress: info.progress, device });
      } else if (info.status === 'done') {
        post({ type: 'progress', phase: 'init', progress: 100, device });
      }
    },
  })) as ImageSegmentationPipeline;
  return { segmenter, device };
}

/** Returns the loaded pipeline, creating it for the given backend if needed. */
function getSegmenter(device: CutoutDevice): Promise<LoadedSegmenter> {
  if (!loaded || loadedDevice !== device) {
    loadedDevice = device;
    loaded = createSegmenter(device).catch((error) => {
      // Allows a retry on the next request, e.g. after a network hiccup.
      loaded = null;
      loadedDevice = null;
      throw error;
    });
  }
  return loaded;
}

/** Frees the current pipeline, e.g. before switching from WebGPU to the CPU. */
async function disposeSegmenter(): Promise<void> {
  const current = loaded;
  loaded = null;
  loadedDevice = null;
  if (!current) {
    return;
  }
  try {
    await (await current).segmenter.dispose();
  } catch {
    // A pipeline that failed to load has nothing to free.
  }
}

/** Runs the model and copies the single-channel mask into a transferable buffer. */
async function runSegmentation(segmenter: ImageSegmentationPipeline, url: string): Promise<{ data: Uint8Array; width: number; height: number }> {
  // Single-output models (BiRefNet, ISNet, RMBG) yield one mask, resized to the original image size.
  const [result] = await segmenter(url);
  const mask = result.mask;
  const data = new Uint8Array(mask.width * mask.height);
  const channels = mask.channels;
  for (let i = 0; i < data.length; i++) {
    data[i] = mask.data[i * channels];
  }
  return { data, width: mask.width, height: mask.height };
}

async function segment(device: CutoutDevice, url: string): Promise<{ data: Uint8Array; width: number; height: number; device: CutoutDevice }> {
  const { segmenter } = await getSegmenter(device);
  post({ type: 'progress', phase: 'inference', progress: 0, device });
  return { ...(await runSegmentation(segmenter, url)), device };
}

async function handleCutout(request: CutoutRequest): Promise<void> {
  const preferGpu = loadedDevice === 'wasm' ? false : request.allowWebGpu && (loadedDevice === 'webgpu' || (await canUseWebGpu()));
  const url = URL.createObjectURL(request.image);
  try {
    let result;
    if (preferGpu) {
      try {
        result = await segment('webgpu', url);
      } catch (error) {
        // A file that could not be downloaded is no fault of the GPU: the CPU model would fail the same
        // way, and the device must not be marked as unable to run WebGPU for good.
        if (DOWNLOAD_FAILED.test(errorText(error))) {
          throw error;
        }
        // Typical causes: shader limits of the GPU, lost device, missing fp16 support.
        console.warn('[token-cutout] WebGPU failed, switching to CPU:', error);
        post({ type: 'fallback', reason: errorText(error) });
        await disposeSegmenter();
        result = await segment('wasm', url);
      }
    } else {
      result = await segment('wasm', url);
    }
    post({ type: 'result', id: request.id, mask: result.data, width: result.width, height: result.height, device: result.device }, [result.data.buffer]);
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
