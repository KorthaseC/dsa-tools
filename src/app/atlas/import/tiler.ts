import { TileLayerId } from '../models/atlas.models';
import { MapImage } from './module-parser';

export const TILE_SIZE = 512;

export interface TileEncoder {
  mimeType: string;
  encode(canvas: OffscreenCanvas): Promise<Blob>;
}

/**
 * WebP where the browser can encode it (Chromium, Firefox); otherwise JPEG for the opaque base map
 * and PNG for the transparent overlays — Safari's canvas silently falls back to PNG for WebP.
 */
export async function createEncoder(transparent: boolean): Promise<TileEncoder> {
  const canvas = new OffscreenCanvas(1, 1);
  canvas.getContext('2d'); // convertToBlob throws on a canvas without a rendering context
  const probe = await canvas.convertToBlob({ type: 'image/webp', quality: 0.8 });
  if (probe.type === 'image/webp') {
    return { mimeType: 'image/webp', encode: (c) => c.convertToBlob({ type: 'image/webp', quality: 0.82 }) };
  }
  return transparent
    ? { mimeType: 'image/png', encode: (c) => c.convertToBlob({ type: 'image/png' }) }
    : { mimeType: 'image/jpeg', encode: (c) => c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }) };
}

/** Lowest zoom: the level at which the whole map fits into a single tile. */
export function minZoomFor(map: { width: number; height: number }, tileSize = TILE_SIZE): number {
  return Math.min(0, Math.floor(Math.log2(tileSize / Math.max(map.width, map.height))));
}

/** Number of tile positions of a full pyramid (zoom 0 down to minZoom). */
export function countTiles(map: { width: number; height: number }, minZoom: number, tileSize = TILE_SIZE): number {
  let count = 0;
  for (let z = 0; z >= minZoom; z--) {
    const scale = 2 ** z;
    count += Math.ceil((map.width * scale) / tileSize) * Math.ceil((map.height * scale) / tileSize);
  }
  return count;
}

export interface PyramidOptions {
  layer: TileLayerId;
  map: { width: number; height: number };
  minZoom: number;
  tileSize?: number;
  encoder: TileEncoder;
  /** Drop fully transparent tiles (label overlays are mostly empty). */
  skipEmpty: boolean;
  /** Called once per tile position, with null for a skipped empty tile. */
  onTile(z: number, x: number, y: number, blob: Blob | null): Promise<void>;
}

interface Placed {
  image: MapImage;
  bitmap: ImageBitmap;
}

/**
 * Cuts the map images into a tile pyramid. Zoom 0 is native resolution; each lower level is the
 * previous one halved (better quality than scaling the original down in one step).
 *
 * Memory: as long as tile borders coincide with the borders between map images, each image is
 * decoded and tiled on its own — only one 8192² part (256 MB) is alive at a time instead of the
 * whole ~500 MB map. Only the small levels that straddle image borders are composed from all images.
 */
export async function buildTilePyramid(images: MapImage[], options: PyramidOptions): Promise<void> {
  const tileSize = options.tileSize ?? TILE_SIZE;
  const canvas = new OffscreenCanvas(tileSize, tileSize);
  const ctx = canvas.getContext('2d', { willReadFrequently: options.skipEmpty })!;

  const span = (z: number) => tileSize / 2 ** z;
  const aligned = (z: number) => images.every((img) => img.x % span(z) === 0 && img.y % span(z) === 0);
  // Highest zoom that still needs composing: everything above it is aligned and tiled per image.
  let firstComposed = 0;
  while (firstComposed >= options.minZoom && aligned(firstComposed)) firstComposed--;

  const emit = async (z: number, placed: Placed[], cols: [number, number], rows: [number, number]) => {
    const scale = 2 ** z;
    for (let ty = rows[0]; ty <= rows[1]; ty++) {
      for (let tx = cols[0]; tx <= cols[1]; tx++) {
        ctx.clearRect(0, 0, tileSize, tileSize);
        if (options.encoder.mimeType === 'image/jpeg') {
          ctx.fillStyle = '#e8dcc0';
          ctx.fillRect(0, 0, tileSize, tileSize);
        }
        for (const { image, bitmap } of placed) drawClipped(ctx, bitmap, image.x * scale, image.y * scale, tx * tileSize, ty * tileSize, tileSize);
        const empty = options.skipEmpty && isTransparent(ctx, tileSize);
        await options.onTile(z, tx, ty, empty ? null : await options.encoder.encode(canvas));
      }
    }
  };
  const range = (from: number, to: number): [number, number] => [Math.floor(from / tileSize), Math.ceil(to / tileSize) - 1];

  // Per image, while aligned.
  const carried: Placed[] = [];
  for (const image of images) {
    if (firstComposed === 0) break; // not even zoom 0 is aligned → everything is composed below
    let bitmap = await createImageBitmap(image.blob);
    for (let z = 0; z > firstComposed; z--) {
      if (z < 0) bitmap = await halve(bitmap);
      const scale = 2 ** z;
      await emit(z, [{ image, bitmap }], range(image.x * scale, (image.x + image.width) * scale), range(image.y * scale, (image.y + image.height) * scale));
    }
    if (firstComposed >= options.minZoom) carried.push({ image, bitmap: await halve(bitmap) });
    else bitmap.close();
  }

  // Composed levels: the remaining images are small by now (or zoom 0 was never aligned).
  let placed = firstComposed === 0 ? await Promise.all(images.map(async (image) => ({ image, bitmap: await createImageBitmap(image.blob) }))) : carried;
  for (let z = firstComposed; z >= options.minZoom; z--) {
    if (z < firstComposed) placed = await Promise.all(placed.map(async (p) => ({ image: p.image, bitmap: await halve(p.bitmap) })));
    const scale = 2 ** z;
    await emit(z, placed, range(0, options.map.width * scale), range(0, options.map.height * scale));
  }
  placed.forEach((p) => p.bitmap.close());
}

/** Draws the part of a bitmap (placed at ix/iy) that falls into the tile at tileX/tileY, 1:1. */
function drawClipped(ctx: OffscreenCanvasRenderingContext2D, bitmap: ImageBitmap, ix: number, iy: number, tileX: number, tileY: number, size: number): void {
  const x0 = Math.max(tileX, ix);
  const y0 = Math.max(tileY, iy);
  const x1 = Math.min(tileX + size, ix + bitmap.width);
  const y1 = Math.min(tileY + size, iy + bitmap.height);
  if (x1 <= x0 || y1 <= y0) return;
  ctx.drawImage(bitmap, x0 - ix, y0 - iy, x1 - x0, y1 - y0, x0 - tileX, y0 - tileY, x1 - x0, y1 - y0);
}

async function halve(bitmap: ImageBitmap): Promise<ImageBitmap> {
  const half = await createImageBitmap(bitmap, {
    resizeWidth: Math.max(1, Math.ceil(bitmap.width / 2)),
    resizeHeight: Math.max(1, Math.ceil(bitmap.height / 2)),
    resizeQuality: 'high',
  });
  bitmap.close();
  return half;
}

function isTransparent(ctx: OffscreenCanvasRenderingContext2D, size: number): boolean {
  const data = ctx.getImageData(0, 0, size, size).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return false;
  return true;
}
