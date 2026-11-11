import { AtlasDataset, AtlasGraph, Point } from '../models/atlas.models';
import { MILES_PER_PIXEL } from './travel-modes.const';

/** Builds the runtime routing graph from the stored dataset. */
export function buildGraph(dataset: AtlasDataset): AtlasGraph {
  const positions = new Map<number, Point>();
  for (const place of dataset.places) positions.set(place.id, { x: place.x, y: place.y });
  for (const junction of dataset.junctions) positions.set(junction.id, { x: junction.x, y: junction.y });

  const adjacency = new Map(Object.entries(dataset.connections).map(([id, edges]) => [Number(id), edges]));

  const polylines = new Map<number, Point[]>();
  for (const [id, flat] of Object.entries(dataset.polylines)) {
    const points: Point[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) points.push({ x: flat[i], y: flat[i + 1] });
    polylines.set(Number(id), points);
  }

  return { positions, adjacency, polylines, milesPerPixel: dataset.milesPerPixel ?? MILES_PER_PIXEL };
}

/**
 * Returns the polyline points in travel direction. The stored polyline of an edge is shared by both
 * directions, so it starts at whichever end it was digitised from.
 */
export function orientPolyline(points: Point[], from: Point): Point[] {
  if (points.length < 2) return points;
  const first = points[0];
  const last = points[points.length - 1];
  return squaredDistance(first, from) <= squaredDistance(last, from) ? points : [...points].reverse();
}

function squaredDistance(a: Point, b: Point): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}
