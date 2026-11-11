import { AtlasDataset } from '../models/atlas.models';
import { indexNodes, indexWays, networkStats } from './network';

/** Synthetic data — never real atlas data. A(1) ─l─ B(2) ─f→ junction J, plus an unnamed node U(3). */
function dataset(): AtlasDataset {
  return {
    formatVersion: 1,
    sourceVersion: 'test',
    map: { width: 100, height: 100 },
    places: [
      { id: 1, name: 'Astadt', x: 0, y: 0, type: 'c', searchable: true, status: 'verified' },
      { id: 2, name: 'Bdorf', x: 10, y: 0, type: 's', searchable: true },
      { id: 3, name: 'Unbenannte Siedlung', x: 20, y: 0, type: 'v', searchable: false },
    ],
    junctions: [{ id: 100000, x: 30, y: 0 }],
    connections: {
      '1': [{ to: 2, polyline: 1, length: 10, way: 'l' }],
      '2': [
        { to: 1, polyline: 1, length: 10, way: 'l' },
        { to: 100000, polyline: 2, length: 20, way: 'f', status: 'verified', confidence: 1 },
      ],
      '100000': [{ to: 2, polyline: 2, length: 20, way: 'fr', status: 'verified', confidence: 1 }],
    },
    polylines: { '1': [0, 0, 10, 0], '2': [10, 0, 30, 0] },
    eras: [],
    areaLayers: [],
  };
}

describe('editor network', () => {
  it('tells named places, unnamed routing places and junctions apart', () => {
    const nodes = indexNodes(dataset());
    expect([...nodes.values()].map((n) => [n.id, n.kind])).toEqual([
      [1, 'place'],
      [2, 'place'],
      [3, 'unnamed'],
      [100000, 'junction'],
    ]);
    expect(nodes.get(100000)!.place).toBeNull();
  });

  it('lists every drawn way once, rivers in their downstream direction', () => {
    const ways = indexWays(dataset());
    expect(ways.size).toBe(2);
    expect(ways.get(1)).toEqual(jasmine.objectContaining({ way: 'l', from: 1, to: 2 }));
    expect(ways.get(2)).toEqual(jasmine.objectContaining({ way: 'f', from: 2, to: 100000, status: 'verified' }));
  });

  it('counts the network', () => {
    const data = dataset();
    expect(networkStats(data, indexWays(data))).toEqual({ places: 2, unnamed: 1, junctions: 1, ways: { l: 1, f: 1 }, verifiedPlaces: 1 });
  });
});
