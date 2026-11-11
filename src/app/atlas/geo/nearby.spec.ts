import { AtlasGraph, AtlasPlace, Point } from '../models/atlas.models';
import { distanceToLine, nearestPlace, nearestPolyline } from './nearby';

describe('nearby', () => {
  const graph = {
    positions: new Map(),
    adjacency: new Map(),
    milesPerPixel: 1,
    polylines: new Map<number, Point[]>([
      [1, [{ x: 0, y: 0 }, { x: 100, y: 0 }]],
      [2, [{ x: 0, y: 50 }, { x: 100, y: 50 }]],
    ]),
  } as AtlasGraph;

  it('finds the closest way within reach', () => {
    expect(nearestPolyline(graph, { x: 50, y: 10 }, 15)).toBe(1);
    expect(nearestPolyline(graph, { x: 50, y: 40 }, 15)).toBe(2);
    expect(nearestPolyline(graph, { x: 50, y: 25 }, 15)).toBeNull();
  });

  it('measures to the segment, not just its corners', () => {
    expect(distanceToLine([{ x: 0, y: 0 }, { x: 100, y: 0 }], { x: 50, y: 3 })).toBe(3);
    expect(distanceToLine([{ x: 0, y: 0 }, { x: 100, y: 0 }], { x: 103, y: 4 })).toBe(5);
    expect(distanceToLine([{ x: 0, y: 0 }, { x: 100, y: 0 }], { x: 50, y: 300 }, 10)).toBe(Infinity);
  });

  it('finds the closest accepted place within reach', () => {
    const places = [
      { id: 1, name: 'See', x: 10, y: 10, type: 'w', searchable: true },
      { id: 2, name: 'Dorf', x: 12, y: 10, type: 'v', searchable: true },
    ] as AtlasPlace[];
    expect(nearestPlace(places, { x: 13, y: 10 }, 20, (p) => p.type === 'w')!.name).toBe('See');
    expect(nearestPlace(places, { x: 13, y: 10 }, 20, () => true)!.name).toBe('Dorf');
    expect(nearestPlace(places, { x: 100, y: 10 }, 20, () => true)).toBeNull();
  });
});
