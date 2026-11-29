/**
 * Shared model of the token generator: geometry, state and small canvas helpers.
 * Everything below this folder's component is free of Angular, so it can be tested and reused on its own.
 */

import type { BloodSpot } from './token-blood';
import { SOLID, type FigureInfo, type Mask } from './token-mask';
import type { ParticleLayer } from './token-particles';

/** Logical edge length of the token. All layout maths uses these units, whatever the canvas resolution. */
export const TOKEN_SIZE = 512;
export const TOKEN_EXPORT_SIZE = 1024;
/** Longest edge of the subject mask and the brush layers. Enough for a 1024 px export and keeps painting fluid. */
export const WORK_SIZE = 1024;
export const TAU = Math.PI * 2;

/**
 * Radii of Coin.png relative to half its width: the hole and the outer edge of the ring. Measured on
 * the image; its ring is neither quite round nor quite centred, so both vary by about ±0.03.
 */
const HOLE_RATIO = 0.66;
const RING_RATIO = 0.92;
/** Coin size per room level (little / medium / much room around the coin). */
const COIN_SCALES = [0.96, 0.8, 0.66];

export interface CoinGeometry {
  center: number;
  /** Half the edge length of the drawn coin image. */
  half: number;
  rIn: number;
  rOut: number;
}

export function coinGeometry(room: number): CoinGeometry {
  const half = (TOKEN_SIZE / 2) * COIN_SCALES[room];
  return { center: TOKEN_SIZE / 2, half, rIn: half * HOLE_RATIO, rOut: half * RING_RATIO };
}

export type Point = [number, number];

export function polar(geo: CoinGeometry, angle: number, radius: number): Point {
  return [geo.center + Math.cos(angle) * radius, geo.center + Math.sin(angle) * radius];
}

/** Position (top-left corner) and zoom of the picture in logical units. */
export interface TokenLayout {
  x: number;
  y: number;
  scale: number;
}

/** Brush layers in picture coordinates, so corrections stick to the picture when it is moved or zoomed. */
export interface PaintLayers {
  front: HTMLCanvasElement;
  back: HTMLCanvasElement;
  particles: HTMLCanvasElement;
  /** Changes with every edit; lets the renderer cache what depends on the layers. */
  revision: number;
  hasParticleArea: boolean;
}

/** Everything that belongs to the loaded picture. */
export interface TokenSource {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** Cleaned subject mask, `null` until the background was removed. */
  mask: Mask | null;
  /** The same mask as an alpha-only canvas for compositing. */
  maskCanvas: HTMLCanvasElement | null;
  figure: FigureInfo | null;
  paint: PaintLayers;
}

export interface TokenStyle {
  /** 0..2: how much room the coin leaves around itself. */
  room: number;
  /** Lets the figure break out of the coin; off keeps it inside the frame. */
  popOut: boolean;
  shadow: boolean;
  /** How badly the ring shatters where it breaks: 0 not at all … 1 into many pieces that fly far. */
  shatter: number;
  /** Seed of every ring damage, so preview and export match and stages build on each other. */
  seed: number;
  /** Angles of breaks set by hand and of detected breaks removed by hand. */
  extraBreaks: number[];
  removedBreaks: number[];
  /** 0 (unhurt) .. 5 (dead). */
  injury: number;
  /** Lets an injury spatter the ring by itself. */
  blood: boolean;
  /** Spatters set by hand. */
  bloodSpots: BloodSpot[];
  particles: ParticleLayer[];
  /** Moment of the particle animation a still token shows, in seconds. */
  moment: number;
}

export const DEFAULT_TOKEN_STYLE: TokenStyle = {
  room: 0,
  popOut: false,
  shadow: true,
  shatter: 0,
  seed: 1,
  extraBreaks: [],
  removedBreaks: [],
  injury: 0,
  blood: false,
  bloodSpots: [],
  particles: [],
  moment: 0,
};

export interface TokenScene {
  source: TokenSource | null;
  coin: CanvasImageSource | null;
  layout: TokenLayout;
  style: TokenStyle;
}

/** Small deterministic random generator (mulberry32): the same seed always gives the same sequence. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createCanvas(width: number, height = width): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

const layers = new Map<string, CanvasRenderingContext2D>();

/**
 * Returns a reusable scratch layer of `size` pixels whose context draws in logical units.
 * Layers are kept per name, so a render pass allocates nothing after the first frame.
 * It comes back cleared, unless `keep` asks for what was drawn on it last time.
 */
export function layer(name: string, size: number, readback = false, keep = false): CanvasRenderingContext2D {
  // Keyed by size as well: editor, preview and export render in turns and must not resize each other's layers.
  const key = `${name}@${size}`;
  let ctx = layers.get(key);
  if (!ctx) {
    ctx = createCanvas(size).getContext('2d', { willReadFrequently: readback })!;
    layers.set(key, ctx);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  if (!keep) {
    ctx.clearRect(0, 0, size, size);
  }
  ctx.setTransform(size / TOKEN_SIZE, 0, 0, size / TOKEN_SIZE, 0, 0);
  return ctx;
}

/** Draws a whole layer onto a context that draws in logical units. */
export function drawLayer(ctx: CanvasRenderingContext2D, source: CanvasRenderingContext2D): void {
  ctx.drawImage(source.canvas, 0, 0, TOKEN_SIZE, TOKEN_SIZE);
}

/** Draws a picture-space canvas (the picture itself, its mask or a brush layer) at the current layout. */
export function drawInPicture(ctx: CanvasRenderingContext2D, scene: TokenScene, picture: CanvasImageSource): void {
  const { source, layout } = scene;
  ctx.drawImage(picture, layout.x, layout.y, source!.width * layout.scale, source!.height * layout.scale);
}

/** Turns a mask into an alpha-only canvas of the same size. */
export function maskToCanvas(mask: Mask): HTMLCanvasElement {
  const canvas = createCanvas(mask.width, mask.height);
  const image = new ImageData(mask.width, mask.height);
  mask.data.forEach((value, index) => (image.data[index * 4 + 3] = value));
  canvas.getContext('2d')!.putImageData(image, 0, 0);
  return canvas;
}

/**
 * Reads the mask straight from a picture that already comes without background (transparent PNG / WebP).
 * Returns `null` for an ordinary opaque picture.
 */
export function maskFromAlpha(image: CanvasImageSource, width: number, height: number): Mask | null {
  const ctx = createCanvas(width, height).getContext('2d')!;
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  let clear = 0;
  for (let index = 0; index < data.length; index++) {
    data[index] = pixels[index * 4 + 3];
    if (data[index] <= SOLID) clear++;
  }
  return clear > data.length * 0.05 ? { data, width, height } : null;
}
