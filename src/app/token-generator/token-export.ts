/** Turns a scene into files: still images, and one loop of the particle animation as a video. */

import { TOKEN_EXPORT_SIZE, createCanvas, type TokenScene } from './token-model';
import { PARTICLE_LOOP } from './token-particles';
import { renderToken } from './token-renderer';

export type ImageFormat = 'png' | 'webp';

export interface TokenFile {
  blob: Blob;
  /** File name including extension. */
  fileName: string;
}

const ANIMATION_SIZE = 512;
const ANIMATION_FPS = 30;
/** Formats that keep transparency, best first. */
const VIDEO_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/**
 * The best WebM type this browser can record, or `undefined` when it records none. Safari, for one,
 * records MP4 only, which would end up in a file named .webm without transparency.
 */
export function webmType(): string | undefined {
  return typeof MediaRecorder === 'undefined' ? undefined : VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

/** Renders the scene as it is exported, without any editor aids. */
export function renderStill(scene: TokenScene, size = TOKEN_EXPORT_SIZE): HTMLCanvasElement {
  const canvas = createCanvas(size);
  renderToken(canvas.getContext('2d')!, size, scene);
  return canvas;
}

/** Encodes a canvas as a file. A browser without WebP encoding answers with a PNG; the file name follows what it really is. */
export async function encodeImage(canvas: HTMLCanvasElement, name: string, format: ImageFormat): Promise<TokenFile> {
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((result) => resolve(result!), `image/${format}`));
  return { blob, fileName: `${name}.${blob.type === 'image/webp' ? 'webp' : 'png'}` };
}

/**
 * Records one loop of the particle animation as a WebM video with transparency.
 *
 * Every frame is rendered for its exact time and handed to the recorder by hand, so none is skipped
 * or taken twice and the end joins the beginning. The recorder works in real time, so this takes as
 * long as the loop lasts. Only offered where `webmType()` finds a type.
 */
export async function recordAnimation(scene: TokenScene): Promise<Blob> {
  const canvas = createCanvas(ANIMATION_SIZE);
  const ctx = canvas.getContext('2d')!;
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  const recorder = new MediaRecorder(stream, { mimeType: webmType(), videoBitsPerSecond: 12_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => chunks.push(event.data);
  const stopped = new Promise((resolve) => (recorder.onstop = resolve));

  // Drawn once before the clock starts: this builds everything that stays the same in every frame.
  renderToken(ctx, ANIMATION_SIZE, scene, { time: 0 });
  recorder.start();
  const start = performance.now();
  for (let frame = 0; frame < ANIMATION_FPS * PARTICLE_LOOP; frame++) {
    renderToken(ctx, ANIMATION_SIZE, scene, { time: frame / ANIMATION_FPS });
    track.requestFrame();
    const due = start + ((frame + 1) * 1000) / ANIMATION_FPS;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, due - performance.now())));
  }
  recorder.stop();
  track.stop();
  await stopped;
  return new Blob(chunks, { type: 'video/webm' });
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  link.click();
  // Safari on iOS reads the file only once the download is confirmed in its dialog, so the address
  // has to outlive that dialog.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
