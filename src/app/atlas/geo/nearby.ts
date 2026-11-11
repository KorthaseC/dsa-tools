import { AtlasGraph, AtlasPlace, Point } from '../models/atlas.models';

/** The drawn way closest to the point, if one passes within `maxDistance` map pixels. */
export function nearestPolyline(graph: AtlasGraph, point: Point, maxDistance: number): number | null {
  let best: number | null = null;
  let bestDistance = maxDistance;
  for (const [id, line] of graph.polylines) {
    const distance = distanceToLine(line, point, bestDistance);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = id;
    }
  }
  return best;
}

/** The accepted place closest to the point, if one lies within `maxDistance` map pixels. */
export function nearestPlace(places: readonly AtlasPlace[], point: Point, maxDistance: number, accept: (place: AtlasPlace) => boolean): AtlasPlace | null {
  let best: AtlasPlace | null = null;
  let bestDistance = maxDistance;
  for (const place of places) {
    if (!accept(place)) continue;
    const distance = Math.hypot(place.x - point.x, place.y - point.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = place;
    }
  }
  return best;
}

/**
 * Shortest distance from the point to the line. Returns early with `Infinity` when the line's
 * bounding box is already farther away than `cutoff`, which makes a search over all ways cheap.
 */
export function distanceToLine(line: readonly Point[], point: Point, cutoff = Infinity): number {
  if (!line.length) return Infinity;
  if (cutoff < Infinity) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of line) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
    if (point.x < minX - cutoff || point.x > maxX + cutoff || point.y < minY - cutoff || point.y > maxY + cutoff) return Infinity;
  }
  if (line.length === 1) return Math.hypot(line[0].x - point.x, line[0].y - point.y);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) best = Math.min(best, distanceToSegment(point, line[i - 1], line[i]));
  return best;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
