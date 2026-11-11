import { pixelAt, webp } from '../testing/test-images';
import { MapImage } from './module-parser';
import { buildTilePyramid, countTiles, createEncoder, minZoomFor, TileEncoder } from './tiler';

// PNG keeps colours exact, so pixels can be compared without lossy-codec tolerance.
const png: TileEncoder = { mimeType: 'image/png', encode: (c) => c.convertToBlob({ type: 'image/png' }) };

const RED = [255, 0, 0, 255];
const GREEN = [0, 128, 0, 255];
const YELLOW = [255, 255, 0, 255];

/** 40 × 40 map in a 2 × 2 grid of unequal parts — the dsa5-atlas layout in miniature. */
async function grid(): Promise<MapImage[]> {
  return [
    { blob: await webp(32, 32, 'red'), x: 0, y: 0, width: 32, height: 32 },
    { blob: await webp(8, 32, 'green'), x: 32, y: 0, width: 8, height: 32 },
    { blob: await webp(32, 8, 'blue'), x: 0, y: 32, width: 32, height: 8 },
    { blob: await webp(8, 8, 'yellow'), x: 32, y: 32, width: 8, height: 8 },
  ];
}

async function run(images: MapImage[], skipEmpty = false) {
  const map = { width: 40, height: 40 };
  const minZoom = minZoomFor(map, 16);
  const tiles = new Map<string, Blob | null>();
  const visits: string[] = [];
  await buildTilePyramid(images, {
    layer: 'base',
    map,
    minZoom,
    tileSize: 16,
    encoder: png,
    skipEmpty,
    onTile: async (z, x, y, blob) => {
      visits.push(`${z}/${x}/${y}`);
      tiles.set(`${z}/${x}/${y}`, blob);
    },
  });
  return { tiles, visits, minZoom, map };
}

describe('createEncoder', () => {
  it('encodes tiles as WebP where the browser supports it', async () => {
    const encoder = await createEncoder(true);
    const canvas = new OffscreenCanvas(8, 8);
    canvas.getContext('2d')!.fillRect(0, 0, 4, 4);

    const blob = await encoder.encode(canvas);

    expect(encoder.mimeType).toBe('image/webp'); // the test runner is Chrome
    expect(blob.type).toBe('image/webp');
  });
});

describe('buildTilePyramid', () => {
  it('visits every tile position of every level exactly once', async () => {
    const { visits, minZoom, map } = await run(await grid());

    expect(minZoom).toBe(-2); // 40 px at 1/4 = 10 px ≤ one 16 px tile
    expect(visits.length).toBe(countTiles(map, minZoom, 16)); // 9 + 4 + 1
    expect(new Set(visits).size).toBe(visits.length);
  });

  it('cuts native tiles from the right part and leaves the area outside the map transparent', async () => {
    const { tiles } = await run(await grid());

    expect(await pixelAt(tiles.get('0/0/0')!, 5, 5)).toEqual(RED);
    expect(await pixelAt(tiles.get('0/2/0')!, 2, 2)).toEqual(GREEN); // map x 34 → green part
    expect((await pixelAt(tiles.get('0/2/0')!, 12, 2))[3]).toBe(0); // map x 44 → beyond the map
  });

  it('composes the level that straddles the part borders from all parts', async () => {
    const { tiles } = await run(await grid());

    const overview = tiles.get('-2/0/0')!; // the whole map in 10 × 10 px
    expect(await pixelAt(overview, 2, 2)).toEqual(RED);
    expect(await pixelAt(overview, 9, 9)).toEqual(YELLOW);
  });

  it('reports fully transparent overlay tiles as null', async () => {
    const canvas = new OffscreenCanvas(40, 40);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'black';
    ctx.fillRect(0, 0, 4, 4); // a single label in the top-left corner
    const overlay: MapImage = { blob: await canvas.convertToBlob({ type: 'image/png' }), x: 0, y: 0, width: 40, height: 40 };

    const { tiles } = await run([overlay], true);

    expect(tiles.get('0/0/0')).not.toBeNull();
    expect(tiles.get('0/1/1')).toBeNull();
    expect(tiles.get('-2/0/0')).not.toBeNull();
  });
});
