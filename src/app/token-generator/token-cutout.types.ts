/**
 * Shared types and constants between the background removal worker and its service.
 * Kept free of any runtime dependency so the main bundle never pulls in Transformers.js.
 */

export type CutoutDevice = 'webgpu' | 'wasm';

export interface CutoutModelConfig {
  /** Folder below `CUTOUT_MODEL_HOST`, laid out like the Hugging Face repository it was mirrored from. */
  id: string;
  /** Weight precision Transformers.js should load. */
  dtype: 'fp16' | 'fp32';
  /** Overrides the ONNX file name (without `.onnx`) when the repository does not follow the dtype naming. */
  fileName?: string;
  /** Approximate download size, shown before the first load. */
  sizeLabel: string;
}

/**
 * Where the models are served from: our own server, so no third party learns about a visitor (the
 * privacy notice promises exactly that). The files are uploaded there once, outside the app deploy;
 * see "KI-Modelle selbst hosten" in the README and `scripts/fetch-cutout-models.mjs`.
 */
export const CUTOUT_MODEL_HOST = '/models/';

/** Where the ONNX runtime files are served from; `angular.json` copies them there from `onnxruntime-web`. */
export const CUTOUT_RUNTIME_PATH = '/assets/ort/';

/**
 * BiRefNet lite (MIT licence) per backend. Good edges on illustrations and photos; cached by the browser after the first load.
 * The folder names carry a version, so a changed model gets a new address and the files may be cached forever.
 *
 * WebGPU: a graph-patched export of the same weights (mirrored from jiabins0303/birefnet-lite-1024-webgpu). The
 * stock export contains Split/Concat nodes with up to 32 outputs, which need more storage buffers per shader than
 * browsers expose (Chrome caps the limit at 16). The patched graph needs at most 8. The file is already fp16, so
 * dtype 'fp32' keeps Transformers.js from appending a dtype suffix to the file name.
 *
 * WASM (CPU): the stock fp32 export (mirrored from onnx-community/BiRefNet_lite-ONNX), used when WebGPU is missing or fails.
 */
export const CUTOUT_MODELS: Record<CutoutDevice, CutoutModelConfig> = {
  webgpu: { id: 'birefnet-lite-webgpu-v1', dtype: 'fp32', fileName: 'model_fp16', sizeLabel: 'ca. 115 MB' },
  wasm: { id: 'birefnet-lite-v1', dtype: 'fp32', sizeLabel: 'ca. 225 MB' },
};

/** Storage buffers per shader stage the WebGPU model needs. Adapters below this go straight to the CPU backend. */
export const CUTOUT_MIN_STORAGE_BUFFERS = 8;

export interface CutoutRequest {
  type: 'cutout';
  id: number;
  image: Blob;
  /** False once WebGPU has failed on this device before; the worker then uses the CPU backend only. */
  allowWebGpu: boolean;
}

export type CutoutPhase = 'download' | 'init' | 'inference';

export interface CutoutProgressMessage {
  type: 'progress';
  phase: CutoutPhase;
  /** 0..100 */
  progress: number;
  device: CutoutDevice;
}

/** Sent when WebGPU failed and the worker switched to the CPU backend. */
export interface CutoutFallbackMessage {
  type: 'fallback';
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

export type CutoutWorkerMessage = CutoutProgressMessage | CutoutFallbackMessage | CutoutResultMessage | CutoutErrorMessage;

/** Result handed to the component: the mask in image pixel space. */
export interface CutoutMask {
  data: Uint8Array;
  width: number;
  height: number;
}
