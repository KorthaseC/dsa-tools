/**
 * Shared types, constants and the WebGPU check of the background removal worker and its service.
 * Kept free of any runtime dependency so the main bundle never pulls in Transformers.js.
 */

export type CutoutDevice = 'webgpu' | 'wasm';

/**
 * Why the cut-out runs on the CPU, so the page can say why and what would help:
 * - 'firefox': Firefox, whose WebGPU ONNX Runtime does not work with yet
 * - 'no-webgpu': the browser has no WebGPU at all
 * - 'no-gpu': WebGPU exists but offers no graphics card; mostly graphics acceleration is switched off
 * - 'weak-gpu': the graphics card offers too few storage buffers for the model
 * - 'failed': WebGPU failed on this device, now or not long ago
 */
export type CutoutCpuReason = 'firefox' | 'no-webgpu' | 'no-gpu' | 'weak-gpu' | 'failed';

export interface CutoutModelConfig {
  /** Folder below `CUTOUT_MODEL_HOST`, laid out like the Hugging Face repository it was mirrored from. */
  id: string;
  /** Weight precision Transformers.js should load; 'fp32' loads `onnx/model.onnx`. */
  dtype: 'fp16' | 'fp32';
  /** Approximate download size, shown before the first load. */
  sizeLabel: string;
}

/**
 * Where the models are served from: our own server, so no third party learns about a visitor (the
 * privacy notice promises exactly that). The files are uploaded there once, outside the app deploy;
 * see "Self-hosted AI models" in the README and `scripts/fetch-cutout-models.mjs`.
 */
export const CUTOUT_MODEL_HOST = '/models/';

/** Where the ONNX runtime files are served from; `angular.json` copies them there from `onnxruntime-web`. */
export const CUTOUT_RUNTIME_PATH = '/assets/ort/';

/**
 * ONNX runtime build for the CPU backend: the plain WebAssembly build, without the WebGPU code of the
 * default (asyncify) build. About half the size and no WebGPU state that could get in the way.
 */
export const CUTOUT_CPU_RUNTIME = { mjs: 'ort-wasm-simd-threaded.mjs', wasm: 'ort-wasm-simd-threaded.wasm' };

/**
 * BiRefNet lite (MIT licence) per backend. Good edges on illustrations and photos; cached by the browser after the first load.
 * The folder names carry a version, so a changed model gets a new address and the files may be cached forever.
 *
 * WebGPU: a graph-patched export of the same weights (mirrored from jiabins0303/birefnet-lite-1024-webgpu). The
 * stock export contains Split/Concat nodes with up to 32 outputs, which need more storage buffers per shader than
 * browsers expose (Chrome caps the limit at 16). The patched graph needs at most 8. The file is already fp16 and
 * mirrored as onnx/model.onnx, so dtype 'fp32' loads it as it is.
 *
 * WASM (CPU): the stock fp32 export (onnx-community/BiRefNet_lite-ONNX), rewritten by
 * `scripts/patch-cutout-model.py` so a run fits into the WebAssembly heap (about 1.6 GB instead of more
 * than the 4 GB limit, which ended every run in "std::bad_alloc"). Same weights, same results.
 */
export const CUTOUT_MODELS: Record<CutoutDevice, CutoutModelConfig> = {
  webgpu: { id: 'birefnet-lite-webgpu-v2', dtype: 'fp32', sizeLabel: 'ca. 115 MB' },
  wasm: { id: 'birefnet-lite-v2', dtype: 'fp32', sizeLabel: 'ca. 180 MB' },
};

/** Storage buffers per shader stage the WebGPU model needs. Adapters below this go straight to the CPU backend. */
export const CUTOUT_MIN_STORAGE_BUFFERS = 8;

/**
 * Browsers whose WebGPU implementation ONNX Runtime's WebGPU backend does not work with yet. Firefox
 * rejects some of its shaders ("Pad": "Error matching ShaderStages ... against the pipeline"), so these
 * go straight to the CPU instead of downloading the WebGPU model first. A failure elsewhere is still
 * caught by the fallback.
 */
export const CUTOUT_WEBGPU_UNSUPPORTED_BROWSER = /\bFirefox\//;

/**
 * Why WebGPU cannot run the model in this browser, or null if it can. The worker picks its backend with
 * it; the page asks early, to explain a slow cut-out before anything is downloaded. `navigator.gpu` alone
 * is not enough: with graphics acceleration switched off (or a blocked driver) there is no adapter, and
 * some GPUs expose WebGPU with too low limits.
 */
export async function webGpuObstacle(): Promise<CutoutCpuReason | null> {
  if (CUTOUT_WEBGPU_UNSUPPORTED_BROWSER.test(navigator.userAgent)) {
    return 'firefox';
  }
  // Typed as always there, but missing in browsers without WebGPU.
  const gpu = navigator.gpu as GPU | undefined;
  if (!gpu) {
    return 'no-webgpu';
  }
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) {
      return 'no-gpu';
    }
    return adapter.limits.maxStorageBuffersPerShaderStage >= CUTOUT_MIN_STORAGE_BUFFERS ? null : 'weak-gpu';
  } catch {
    return 'no-gpu';
  }
}

export interface CutoutRequest {
  type: 'cutout';
  id: number;
  image: Blob;
  /** False once WebGPU has failed on this device before; the worker then uses the CPU backend only. */
  allowWebGpu: boolean;
}

export type CutoutPhase = 'download' | 'init' | 'inference';

/** Sent once, when the worker has picked its backend for good. */
export interface CutoutBackendMessage {
  type: 'backend';
  device: CutoutDevice;
  /** Why the CPU is used; null on WebGPU. */
  cpuReason: CutoutCpuReason | null;
}

export interface CutoutProgressMessage {
  type: 'progress';
  phase: CutoutPhase;
  /** 0..100 */
  progress: number;
  device: CutoutDevice;
}

/**
 * Sent instead of a result when WebGPU failed for a request. The worker is unusable afterwards; the
 * service replaces it with a fresh CPU-only worker and sends the request again.
 */
export interface CutoutFallbackMessage {
  type: 'fallback';
  id: number;
  reason: string;
}

export interface CutoutResultMessage {
  type: 'result';
  id: number;
  /** Alpha mask, one byte per pixel (0 = background, 255 = subject). */
  mask: Uint8Array;
  width: number;
  height: number;
  device: CutoutDevice;
}

export interface CutoutErrorMessage {
  type: 'error';
  id: number;
  message: string;
}

export type CutoutWorkerMessage = CutoutBackendMessage | CutoutProgressMessage | CutoutFallbackMessage | CutoutResultMessage | CutoutErrorMessage;

/** Result handed to the component: the mask in image pixel space. */
export interface CutoutMask {
  data: Uint8Array;
  width: number;
  height: number;
}
