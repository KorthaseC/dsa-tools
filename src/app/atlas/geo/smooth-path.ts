import { Point } from '../models/atlas.models';

/**
 * Rounds the corners of a drawn way. The module stores ways as corner points about 14 px apart,
 * which shows as kinks once zoomed in. A centripetal Catmull-Rom spline passes through every
 * original point (so it never strays from the data) and, unlike the uniform variant, makes no
 * loops at sharp corners. Only for drawing — routing keeps the module's lengths.
 *
 * @param step target length of a drawn piece in map pixels
 */
export function smoothPath(points: readonly Point[], step = 4): Point[] {
  const path = withoutDuplicates(points);
  if (path.length < 3) return path;

  const last = path.length - 1;
  // Mirrored helper points at both ends, so the curve starts and ends in the direction of the way.
  const at = (i: number): Point =>
    i < 0 ? mirror(path[1], path[0]) : i > last ? mirror(path[last - 1], path[last]) : path[i];

  const result: Point[] = [path[0]];
  for (let i = 0; i < last; i++) {
    const p0 = at(i - 1);
    const p1 = path[i];
    const p2 = path[i + 1];
    const p3 = at(i + 2);
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const pieces = Math.min(16, Math.max(1, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step)));
    for (let k = 1; k < pieces; k++) result.push(catmullRom(p0, p1, p2, p3, t1, t2, t3, t1 + ((t2 - t1) * k) / pieces));
    result.push(p2);
  }
  return result;
}

/** Barry–Goldman evaluation of the segment between p1 (t1) and p2 (t2); p0 sits at t = 0. */
function catmullRom(p0: Point, p1: Point, p2: Point, p3: Point, t1: number, t2: number, t3: number, t: number): Point {
  const lerp = (a: Point, b: Point, ta: number, tb: number): Point => {
    const u = (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  };
  const a1 = lerp(p0, p1, 0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, 0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/** Centripetal parametrisation: knot spacing is the square root of the chord length. */
function knot(a: Point, b: Point): number {
  return Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y));
}

function mirror(neighbour: Point, end: Point): Point {
  return { x: 2 * end.x - neighbour.x, y: 2 * end.y - neighbour.y };
}

/** Consecutive equal points would give a zero knot interval (division by zero). */
function withoutDuplicates(points: readonly Point[]): Point[] {
  const result: Point[] = [];
  for (const p of points) {
    const prev = result[result.length - 1];
    if (!prev || Math.abs(prev.x - p.x) > 0.01 || Math.abs(prev.y - p.y) > 0.01) result.push(p);
  }
  return result;
}
