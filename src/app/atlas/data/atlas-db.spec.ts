import { AtlasDb, tileKey } from './atlas-db';

describe('AtlasDb', () => {
  let db: AtlasDb;

  beforeEach(() => {
    // A unique name per spec keeps runs independent and never touches the user's real import.
    db = new AtlasDb(`atlas-spec-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('reports no import on a fresh database', async () => {
    expect(await db.getMeta()).toBeUndefined();
    expect(await db.getDataset()).toBeUndefined();
  });

  it('stores tile blobs in one batch and reads them back by coordinates', async () => {
    await db.putMany('tiles', [
      [tileKey('base', 0, 1, 2), new Blob(['a'], { type: 'image/webp' })],
      [tileKey('base', -1, 0, 0), new Blob(['bb'], { type: 'image/webp' })],
    ]);

    const tile = await db.getTile('base', 0, 1, 2);
    expect(tile?.size).toBe(1);
    expect(tile?.type).toBe('image/webp');
    expect((await db.getTile('base', -1, 0, 0))?.size).toBe(2);
    expect(await db.getTile('waterNames', 0, 1, 2)).toBeUndefined();
  });

  it('clears every store for a re-import', async () => {
    await db.put('meta', 'status', { placeCount: 1 });
    await db.put('tiles', tileKey('base', 0, 0, 0), new Blob(['x']));
    await db.clear();

    expect(await db.getMeta()).toBeUndefined();
    expect(await db.getTile('base', 0, 0, 0)).toBeUndefined();
  });
});
