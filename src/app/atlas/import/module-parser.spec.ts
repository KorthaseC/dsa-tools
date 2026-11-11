import { gzipSync, strToU8 } from 'fflate';
import { webp } from '../testing/test-images';
import { AREA_LAYER_CORRECTIONS } from './area-corrections';
import { AtlasImportError, parseModule, webpSize } from './module-parser';
import { SourceFiles } from './source-files';

const json = (value: unknown) => new Blob([JSON.stringify(value)]);
const gz = (value: unknown) => new Blob([gzipSync(strToU8(JSON.stringify(value))) as BlobPart]);

/** A synthetic module in the shape of dsa5-atlas — invented places, never real atlas data. */
async function syntheticModule(): Promise<SourceFiles> {
  return new Map<string, Blob>([
    ['module.json', json({ id: 'dsa5-atlas', version: '9.9.9' })],
    [
      'modules/data/nodes.json',
      json({
        Nordheim: { id: 1, x: 10, y: 10, sType: 'c', inhabitants: '1.600', wiki: 'Nordheim' },
        Südweiler: { id: 2, x: 50, y: 30, sType: 'v' },
        Unbekannt_001: { id: 5000, x: 20, y: 20, sType: 'v', excludeFromSearch: true },
        Kaputt: { id: 3, x: null, y: 1, sType: 'c' },
      }),
    ],
    ['modules/data/crossings.json', json({ Crossing_001: { id: 40000, x: 30, y: 20 } })],
    [
      'modules/data/edges.json',
      json({
        connections: {
          '1': [{ t: 2, p: 7, d: 44.7, s: 'l' }, { t: 2, p: 8, d: 50, s: 'bogus' }],
          '2': [{ t: 1, p: 7, d: 44.7, s: 'l' }],
        },
        edges: { '7': [[10.04, 10, 0], [50, 30.06, 44.7]], '8': [[0, 0, 0]] },
      }),
    ],
    [
      'modules/data/eras.json',
      json({ eras: { current: { key: 'current', name: 'DEREATLAS.Era.Current', year: 1048, default: true, regions: 'modules/dsa5-atlas/modules/data/eras/current.json' } } }),
    ],
    [
      'modules/data/eras/current.json',
      json({ mapareas: { political: { src: 'modules/dsa5-atlas/modules/data/geojson/political.geojson.gz', filter: 'political', areas: { nordreich: { dm: 1 } } } } }),
    ],
    [
      'modules/data/geojson/political.geojson.gz',
      gz({
        type: 'FeatureCollection',
        features: [
          { properties: { DN: 1 }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [60, 0], [60, -40], [0, 0]]] } },
          { properties: { DN: 1 }, geometry: { type: 'Polygon', coordinates: [[[1, -1], [2, -1], [2, -2], [1, -1]]] } },
          { properties: { DN: 99 }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, -1], [0, 0]]] } },
        ],
      }),
    ],
    ['modules/data/regions.json', json({ mapareas: { climate: { src: 'x', areas: {} } } })],
    ['lang/de.json', json({ DEREATLAS: { Era: { Current: 'Gegenwart (1048 BF)' } }, DSA5: { REGIONS: { political: { nordreich: 'Nordreich' } } } })],
    // 2 × 2 grid: 40 + 20 wide, 30 + 10 high
    ['icons/maps/aventurien_steffenbrand_part_0.webp', await webp(40, 30)],
    ['icons/maps/aventurien_steffenbrand_part_1.webp', await webp(20, 30)],
    ['icons/maps/aventurien_steffenbrand_part_2.webp', await webp(40, 10)],
    ['icons/maps/aventurien_steffenbrand_part_3.webp', await webp(20, 10)],
    ['icons/maps/wassernamen.webp', await webp(60, 40)],
    ['icons/maps/gelaendenamen.webp', await webp(10, 10)], // wrong size → ignored
  ]);
}

describe('parseModule', () => {
  it('normalizes places, junctions and the way network', async () => {
    const { dataset } = await parseModule(await syntheticModule());

    expect(dataset.sourceVersion).toBe('9.9.9');
    expect(dataset.places.map((p) => p.name).sort()).toEqual(['Nordheim', 'Südweiler', 'Unbekannt_001']);
    const nordheim = dataset.places.find((p) => p.id === 1)!;
    expect(nordheim).toEqual({ id: 1, name: 'Nordheim', x: 10, y: 10, type: 'c', inhabitants: 1600, wiki: 'Nordheim', searchable: true });
    expect(dataset.places.find((p) => p.id === 5000)!.searchable).toBeFalse();
    expect(dataset.junctions).toEqual([{ id: 40000, x: 30, y: 20 }]);

    expect(dataset.connections['1']).toEqual([{ to: 2, polyline: 7, length: 44.7, way: 'l' }]); // unknown way type dropped
    expect(dataset.polylines).toEqual({ '7': [10, 10, 50, 30.1] }); // only referenced, rounded to 0.1 px
  });

  it('places the map parts in their grid and accepts only overlays of the full map size', async () => {
    const { dataset, mapParts, overlays } = await parseModule(await syntheticModule());

    expect(dataset.map).toEqual({ width: 60, height: 40 });
    expect(mapParts.map(({ x, y, width, height }) => [x, y, width, height])).toEqual([
      [0, 0, 40, 30],
      [40, 0, 20, 30],
      [0, 30, 40, 10],
      [40, 30, 20, 10],
    ]);
    expect(overlays.waterNames).toBeDefined();
    expect(overlays.terrainNames).toBeUndefined();
  });

  it('merges the polygons of one area, flips y and translates names', async () => {
    const { dataset } = await parseModule(await syntheticModule());

    expect(dataset.eras).toEqual([{ key: 'current', label: 'Gegenwart (1048 BF)', year: 1048, isDefault: true }]);
    expect(dataset.areaLayers.length).toBe(1); // climate from regions.json is not imported
    const [layer] = dataset.areaLayers;
    expect(layer).toEqual(jasmine.objectContaining({ id: 'current:political', kind: 'political', era: 'current' }));
    expect(layer.areas.length).toBe(1); // DN 99 has no area definition
    expect(layer.areas[0].label).toBe('Nordreich');
    expect(layer.areas[0].polygons.length).toBe(2);
    expect(layer.areas[0].polygons[0][0]).toEqual([0, 0, 60, 0, 60, 40, 0, 0]);
  });

  it('corrects a known misaligned layer only in the file it was measured on', async () => {
    const { vertices, affine } = AREA_LAYER_CORRECTIONS['political.geojson.gz'];
    // A synthetic ring with exactly the fingerprint's vertex count; its first point is (100, 200) in map pixels.
    const ring = Array.from({ length: vertices - 1 }, (_, i) => [100 + (i % 7), -200 - (i % 5)]);
    const files = await syntheticModule();
    files.set(
      'modules/data/geojson/political.geojson.gz',
      gz({ type: 'FeatureCollection', features: [{ properties: { DN: 1 }, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } }] })
    );

    const [a, b, c, d, e, f] = affine;
    const corrected = (await parseModule(files)).dataset.areaLayers[0].areas[0].polygons[0][0];
    expect(corrected[0]).toBeCloseTo(a * 100 + b * 200 + c, 1);
    expect(corrected[1]).toBeCloseTo(d * 100 + e * 200 + f, 1);

    // The default fixture has another vertex count: left alone.
    const untouched = (await parseModule(await syntheticModule())).dataset.areaLayers[0].areas[0].polygons[0][0];
    expect(untouched.slice(0, 2)).toEqual([0, 0]);
  });

  it('rejects a different module and a missing map', async () => {
    const files = await syntheticModule();
    files.set('module.json', json({ id: 'dsa5-core' }));
    await expectAsync(parseModule(files)).toBeRejectedWithError(AtlasImportError, /dsa5-core/);

    const noMap = await syntheticModule();
    [...noMap.keys()].filter((k) => k.includes('part_')).forEach((k) => noMap.delete(k));
    await expectAsync(parseModule(noMap)).toBeRejectedWithError(AtlasImportError, /Kartenbilder/);
  });
});

describe('webpSize', () => {
  it('reads the dimensions from the header', async () => {
    expect(await webpSize(await webp(123, 45))).toEqual({ width: 123, height: 45 });
    expect(await webpSize(new Blob(['not an image at all, just text padding']))).toBeNull();
  });
});
