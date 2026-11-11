import { AtlasDataset } from '../models/atlas.models';
import { indexNodes } from './network';
import { NetworkIndex, SnapOptions, snapAnchor, snapTarget } from './network-index';

// Synthetic test map — never real atlas data.
//
//   A(1) ──l── B(2) ──l── C(3)
//              └──f→ J(100000)
function base(): AtlasDataset {
  return {
    formatVersion: 1,
    sourceVersion: 'test',
    map: { width: 100, height: 100 },
    places: [
      { id: 1, name: 'Astadt', x: 0, y: 0, type: 'c', searchable: true },
      { id: 2, name: 'Bdorf', x: 10, y: 0, type: 's', searchable: true },
      { id: 3, name: 'Chafen', x: 20, y: 0, type: 't', searchable: true },
    ],
    junctions: [{ id: 100000, x: 10, y: 10 }],
    connections: {
      '1': [{ to: 2, polyline: 1, length: 10, way: 'l' }],
      '2': [
        { to: 1, polyline: 1, length: 10, way: 'l' },
        { to: 3, polyline: 2, length: 10, way: 'l' },
        { to: 100000, polyline: 3, length: 10, way: 'f' },
      ],
      '3': [{ to: 2, polyline: 2, length: 10, way: 'l' }],
      '100000': [{ to: 2, polyline: 3, length: 10, way: 'fr' }],
    },
    polylines: { '1': [0, 0, 10, 0], '2': [10, 0, 20, 0], '3': [10, 0, 10, 10] },
    eras: [],
    areaLayers: [],
  };
}

function index(d: AtlasDataset): NetworkIndex {
  return new NetworkIndex(d.polylines, indexNodes(d).values());
}

describe('NetworkIndex', () => {
  it('finds the ways and nodes near a point, nearest first', () => {
    const idx = index(base());
    expect(idx.waysNear({ x: 11, y: 2 }, 3)).toEqual([
      { polyline: 3, distance: 1 },
      { polyline: 2, distance: Math.hypot(0, 2) },
      { polyline: 1, distance: Math.hypot(1, 2) },
    ]);
    expect(idx.nodesNear({ x: 11, y: 2 }, 3).map((n) => n.id)).toEqual([2]);
    expect(idx.waysNear({ x: 50, y: 50 }, 3)).toEqual([]);
  });

  it('finds a long straight way in the middle, far from its points', () => {
    const idx = new NetworkIndex({ '7': [0, 0, 1000, 0] }, []);
    expect(idx.waysNear({ x: 500, y: 1 }, 2).map((w) => w.polyline)).toEqual([7]);
  });
});

describe('snapTarget', () => {
  const options = (patch: Partial<SnapOptions> = {}): SnapOptions => ({ scale: 1, wayPx: 4, hitPx: () => 5, maxHitPx: 5, ...patch });

  it('prefers a node whose dot the click hits over the way beneath it', () => {
    const d = base();
    expect(snapTarget(d, index(d), { x: 10.5, y: 0.5 }, options())).toEqual({ kind: 'node', node: 2, at: { x: 10, y: 0 }, via: null });
  });

  it('docks to a way at the point of its course nearest to the click', () => {
    const d = base();
    expect(snapTarget(d, index(d), { x: 15, y: 3 }, options())).toEqual({ kind: 'way', polyline: 2, at: { x: 15, y: 0 } });
  });

  it('docks to the end node of a way when the click is that close to its end — as the split does', () => {
    const d = base();
    expect(snapTarget(d, index(d), { x: 18.5, y: 1.5 }, options({ hitPx: () => 1 }))).toEqual({ kind: 'node', node: 3, at: { x: 20, y: 0 }, via: 2 });
  });

  it('is open ground away from the network, and reaches less far when zoomed in', () => {
    const d = base();
    expect(snapTarget(d, index(d), { x: 30, y: 30 }, options()).kind).toBe('free');
    expect(snapTarget(d, index(d), { x: 15, y: 3 }, options({ scale: 2 })).kind).toBe('free');
  });

  it('turns a target into the anchor of the drawn way', () => {
    const click = { x: 15, y: 3 };
    expect(snapAnchor({ kind: 'node', node: 3, at: { x: 20, y: 0 }, via: 2 }, click)).toEqual({ node: 3 });
    expect(snapAnchor({ kind: 'way', polyline: 2, at: { x: 15, y: 0 } }, click)).toEqual({ way: 2, x: 15, y: 3 });
    expect(snapAnchor({ kind: 'free', at: click }, click)).toEqual({ x: 15, y: 3 });
  });
});
