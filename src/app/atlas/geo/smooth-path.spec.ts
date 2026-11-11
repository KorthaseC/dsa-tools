import { Point } from '../models/atlas.models';
import { smoothPath } from './smooth-path';

describe('smoothPath', () => {
  const corner: Point[] = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 20 },
  ];

  it('passes through every original point, ends included', () => {
    const smooth = smoothPath(corner);
    for (const p of corner) expect(smooth).toContain(jasmine.objectContaining(p));
    expect(smooth[0]).toEqual(corner[0]);
    expect(smooth[smooth.length - 1]).toEqual(corner[2]);
  });

  it('rounds a corner with pieces of about the given step', () => {
    const smooth = smoothPath(corner, 4);
    expect(smooth.length).toBe(1 + 5 + 5); // two 20 px spans, five pieces each
    const firstSpan = smooth.slice(1, 5);
    expect(firstSpan.some((p) => Math.abs(p.y) > 0.1)).withContext('the span is curved').toBeTrue();
    // …but stays close to the data: no loops or overshooting bulges.
    for (const p of firstSpan) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(20);
      expect(Math.abs(p.y)).toBeLessThan(3);
    }
  });

  it('keeps straight lines straight', () => {
    const smooth = smoothPath([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 30, y: 30 }]);
    for (const p of smooth) expect(p.x).toBeCloseTo(p.y, 6);
  });

  it('copes with duplicates and too short paths', () => {
    expect(smoothPath([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 5, y: 1 }])).toEqual([{ x: 1, y: 1 }, { x: 5, y: 1 }]);
    expect(smoothPath([{ x: 1, y: 1 }])).toEqual([{ x: 1, y: 1 }]);
    expect(smoothPath([])).toEqual([]);
  });
});
