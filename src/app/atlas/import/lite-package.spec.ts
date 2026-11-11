import { unzipSync } from 'fflate';
import { AtlasDb, tileKey } from '../data/atlas-db';
import { AtlasDataset, AtlasMeta } from '../models/atlas.models';
import { buildLitePackage, importLitePackage } from './lite-package';
import { AtlasImportError } from './module-parser';
import { collectFromZip } from './source-files';

const META: AtlasMeta = {
  formatVersion: 1,
  sourceVersion: 'test',
  importedAt: '2026-01-01T00:00:00.000Z',
  map: { width: 10, height: 10 },
  tileLayers: [{ id: 'base', tileSize: 512, minZoom: 0, mimeType: 'image/webp' }],
  placeCount: 1,
};

const DATASET: AtlasDataset = {
  formatVersion: 1,
  sourceVersion: 'test',
  map: { width: 10, height: 10 },
  places: [{ id: 1, name: 'Testort', x: 1, y: 1, type: 'v', searchable: true }],
  junctions: [],
  connections: {},
  polylines: {},
  eras: [],
  areaLayers: [],
};

describe('Lite package', () => {
  const name = () => `atlas-lite-spec-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  let source: AtlasDb;
  let target: AtlasDb;

  beforeEach(async () => {
    source = new AtlasDb(name());
    target = new AtlasDb(name());
    await source.put('dataset', 'main', DATASET);
    await source.putMany('tiles', [
      [tileKey('base', 0, 0, 0), new Blob(['tile-a'], { type: 'image/webp' })],
      [tileKey('base', -1, 0, 0), new Blob(['tile-b'], { type: 'image/webp' })],
    ]);
    await source.put('meta', 'status', META);
  });

  afterEach(async () => {
    await source.destroy();
    await target.destroy();
  });

  it('packs manifest, dataset and tiles with readable paths', async () => {
    const zip = unzipSync(new Uint8Array(await (await buildLitePackage(source)).arrayBuffer()));

    expect(Object.keys(zip).sort()).toEqual(['atlas-lite.json', 'dataset.json', 'tiles/base/-1/0/0.webp', 'tiles/base/0/0/0.webp']);
  });

  it('round-trips into another database with tile types restored', async () => {
    const files = await collectFromZip(await buildLitePackage(source));

    const meta = await importLitePackage(files, target);

    expect(meta.sourceVersion).toBe('test');
    expect(await target.getDataset()).toEqual(DATASET);
    const tile = await target.getTile('base', -1, 0, 0);
    expect(await tile!.text()).toBe('tile-b');
    expect(tile!.type).toBe('image/webp');
    expect((await target.getMeta())!.placeCount).toBe(1);
  });

  it('rejects a package of an unknown format', async () => {
    const files = await collectFromZip(await buildLitePackage(source));
    files.set('atlas-lite.json', new Blob([JSON.stringify({ format: 'something-else', formatVersion: 1, meta: META })]));

    await expectAsync(importLitePackage(files, target)).toBeRejectedWithError(AtlasImportError);
    expect(await target.getMeta()).toBeUndefined();
  });
});
