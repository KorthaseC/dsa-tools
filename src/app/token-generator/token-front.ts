/**
 * The "front" of the token: the parts of the picture that lie above the coin and may stick out of it.
 *
 * front = (automatic ∪ painted to the front) − painted to the back
 *
 * The automatic part follows the position of the picture, the painted parts stick to the picture.
 * Both stay separate, so neither overwrites the other.
 */

import { SOLID } from './token-mask';
import { TOKEN_SIZE, coinGeometry, drawInPicture, layer, type TokenScene } from './token-model';

/** Edge length of the grid the front is worked out on. Coarse on purpose: it is recomputed while dragging. */
const GRID = 256;
const CELL = TOKEN_SIZE / GRID;
/** Within this angle around straight down the figure goes behind the ring, as if it rose out of the coin. */
const BACK_SECTOR = Math.cos((62 * Math.PI) / 180);
/** The rule starts slightly inside the hole, so nothing covers the inner edge of the ring at the bottom. */
const SEED_RATIO = 0.94;
const FRONT = 1;
const BACK = 2;

export interface Front {
  /** The automatic part as a grid-sized alpha canvas. */
  auto: HTMLCanvasElement;
  /** The final front as RGBA grid data, for everything that has to look at it (breaks, particles). */
  pixels: Uint8ClampedArray;
}

let cached: { key: string; scene: TokenScene['source']; front: Front } | null = null;

/** Works out the front for the scene. Cached while picture, position and brush layers stay the same. */
export function buildFront(scene: TokenScene): Front {
  const { layout, style } = scene;
  const source = scene.source!;
  const key = [layout.x, layout.y, layout.scale, style.room, style.popOut, source.paint.revision, source.mask?.width].join('|');
  if (cached?.key === key && cached.scene === source) {
    return cached.front;
  }
  const auto = layer('front-auto', GRID);
  if (source.mask) {
    auto.putImageData(autoFront(scene), 0, 0);
  }
  const grid = layer('front-grid', GRID, true);
  composeFront(grid, scene, auto.canvas);
  const front = { auto: auto.canvas, pixels: grid.getImageData(0, 0, GRID, GRID).data };
  cached = { key, scene: source, front };
  return front;
}

/** Draws the front as an alpha mask in logical units onto a cleared layer. */
export function composeFront(ctx: CanvasRenderingContext2D, scene: TokenScene, auto: HTMLCanvasElement): void {
  const { maskCanvas, paint } = scene.source!;
  if (maskCanvas) {
    drawInPicture(ctx, scene, maskCanvas);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(auto, 0, 0, TOKEN_SIZE, TOKEN_SIZE);
    ctx.globalCompositeOperation = 'source-over';
  }
  drawInPicture(ctx, scene, paint.front);
  ctx.globalCompositeOperation = 'destination-out';
  drawInPicture(ctx, scene, paint.back);
  ctx.globalCompositeOperation = 'source-over';
}

/** Whether the front covers the logical point (x, y). */
export function isFront(front: Front, x: number, y: number): boolean {
  const gx = Math.floor(x / CELL);
  const gy = Math.floor(y / CELL);
  return gx >= 0 && gy >= 0 && gx < GRID && gy < GRID && front.pixels[(gy * GRID + gx) * 4 + 3] > 100;
}

/** Logical points (x, y, x, y, …) on the outline of the front, where silhouette particles start. */
export function frontOutline(front: Front): number[] {
  const points: number[] = [];
  const solid = (gx: number, gy: number): boolean => front.pixels[(gy * GRID + gx) * 4 + 3] > 100;
  for (let gy = 1; gy < GRID - 1; gy++) {
    for (let gx = 1; gx < GRID - 1; gx++) {
      if (solid(gx, gy) && !(solid(gx - 1, gy) && solid(gx + 1, gy) && solid(gx, gy - 1) && solid(gx, gy + 1))) {
        points.push((gx + 0.5) * CELL, (gy + 0.5) * CELL);
      }
    }
  }
  return points;
}

/** Logical points covered by the particle brush, or `null` when nothing was painted. */
export function particleArea(scene: TokenScene): number[] | null {
  const paint = scene.source?.paint;
  if (!paint?.hasParticleArea) {
    return null;
  }
  const grid = layer('front-grid', GRID, true);
  drawInPicture(grid, scene, paint.particles);
  const pixels = grid.getImageData(0, 0, GRID, GRID).data;
  const points: number[] = [];
  for (let index = 0; index < GRID * GRID; index++) {
    if (pixels[index * 4 + 3] > 100) {
      points.push(((index % GRID) + 0.5) * CELL, (Math.floor(index / GRID) + 0.5) * CELL);
    }
  }
  return points;
}

/**
 * The automatic front rule, on the grid:
 * - Inside the hole the figure is in front (it only has to cover what lies behind it there).
 * - From the edge of the hole the decision spreads outwards *through the figure*: whatever leaves the hole
 *   at the top or at the sides stays in front, whatever leaves it at the bottom goes behind the ring.
 *   That keeps an arm or a blade in one piece instead of cutting it in the middle of the ring.
 */
function autoFront(scene: TokenScene): ImageData {
  const { layout, style } = scene;
  const source = scene.source!;
  const mask = source.mask!;
  const geo = coinGeometry(style.room);
  const toMask = mask.width / source.width / layout.scale;
  const seedRadius = geo.rIn * SEED_RATIO;
  const figure = new Uint8Array(GRID * GRID);
  const label = new Uint8Array(GRID * GRID);
  const queue = new Int32Array(GRID * GRID);
  let tail = 0;

  const sideOf = (index: number): number => {
    const dx = ((index % GRID) + 0.5) * CELL - geo.center;
    const dy = (Math.floor(index / GRID) + 0.5) * CELL - geo.center;
    return dy > BACK_SECTOR * Math.hypot(dx, dy) ? BACK : FRONT;
  };

  for (let index = 0; index < GRID * GRID; index++) {
    const x = ((index % GRID) + 0.5) * CELL;
    const y = (Math.floor(index / GRID) + 0.5) * CELL;
    const mx = Math.floor((x - layout.x) * toMask);
    const my = Math.floor((y - layout.y) * toMask);
    if (mx < 0 || my < 0 || mx >= mask.width || my >= mask.height || mask.data[my * mask.width + mx] <= SOLID) continue;
    figure[index] = 1;
    const radius = Math.hypot(x - geo.center, y - geo.center);
    if (radius > seedRadius) continue;
    label[index] = FRONT;
    if (style.popOut && radius > seedRadius - 2 * CELL) {
      label[index] = sideOf(index);
      queue[tail++] = index;
    }
  }

  if (style.popOut) {
    const spread = (from: number, to: number): void => {
      if (figure[to] && !label[to]) {
        label[to] = label[from];
        queue[tail++] = to;
      }
    };
    for (let head = 0; head < tail; head++) {
      const index = queue[head];
      const gx = index % GRID;
      if (gx > 0) spread(index, index - 1);
      if (gx < GRID - 1) spread(index, index + 1);
      if (index >= GRID) spread(index, index - GRID);
      if (index < GRID * (GRID - 1)) spread(index, index + GRID);
    }
    // Parts with no connection to the hole (a floating familiar, say) decide by their own position.
    for (let index = 0; index < GRID * GRID; index++) {
      if (figure[index] && !label[index]) label[index] = sideOf(index);
    }
  }

  // One cell wider than the figure, so the coarse grid never clips the soft edge of the mask.
  const image = new ImageData(GRID, GRID);
  const isFrontCell = (index: number): boolean => index >= 0 && index < GRID * GRID && label[index] === FRONT;
  for (let index = 0; index < GRID * GRID; index++) {
    const front = figure[index]
      ? label[index] === FRONT
      : isFrontCell(index - 1) || isFrontCell(index + 1) || isFrontCell(index - GRID) || isFrontCell(index + GRID);
    if (front) image.data[index * 4 + 3] = 255;
  }
  return image;
}
