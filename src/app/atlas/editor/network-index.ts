import type { AtlasDataset, Point } from '../models/atlas.models';
import { nodePosition, project, splitPoint, WayAnchor } from './ops';

/** Grid cell size (map pixels). */
const CELL = 32;
/** Ways are entered into the grid at points this far apart along them. */
const STEP = CELL / 2;

/**
 * What a click while drawing would dock to: a node; a spot on a way (which gets split there by a
 * new junction); or open ground. A spot on a way close to one of its ends docks to that end's
 * node, exactly as the split does on replay — `via` then names the way.
 */
export type SnapTarget =
  | { kind: 'node'; node: number; at: Point; via: number | null }
  | { kind: 'way'; polyline: number; at: Point }
  | { kind: 'free'; at: Point };

export interface SnapOptions {
  /** Screen pixels per map pixel (2^zoom). */
  scale: number;
  /** How close (screen pixels) the pointer has to be to a way. */
  wayPx: number;
  /** A node's clickable radius on screen. */
  hitPx: (id: number) => number;
  /** The largest of those radii. */
  maxHitPx: number;
}

/**
 * Ways and nodes in a grid, so a lookup around a point only looks at its neighbourhood instead of
 * all ~2400 ways (the pointer moves many times a second while drawing).
 */
export class NetworkIndex {
  private readonly wayCells = new Map<string, number[]>();
  private readonly nodeCells = new Map<string, Array<Point & { id: number }>>();

  constructor(
    private readonly polylines: Readonly<Record<string, number[]>>,
    nodes: Iterable<Point & { id: number }>
  ) {
    for (const [key, flat] of Object.entries(polylines)) {
      const polyline = Number(key);
      for (let i = 0; i + 3 < flat.length; i += 2) {
        const len = Math.hypot(flat[i + 2] - flat[i], flat[i + 3] - flat[i + 1]);
        const steps = Math.max(1, Math.ceil(len / STEP));
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const cell = this.wayCell(cellKey(flat[i] + (flat[i + 2] - flat[i]) * t, flat[i + 1] + (flat[i + 3] - flat[i + 1]) * t));
          if (cell.at(-1) !== polyline) cell.push(polyline);
        }
      }
    }
    for (const node of nodes) {
      const key = cellKey(node.x, node.y);
      (this.nodeCells.get(key) ?? this.nodeCells.set(key, []).get(key)!).push(node);
    }
  }

  /** The ways within `reach` map pixels of `p`, nearest first. */
  waysNear(p: Point, reach: number): Array<{ polyline: number; distance: number }> {
    // A way passes within STEP / 2 of one of its grid points, so look one cell further out.
    const candidates = new Set<number>();
    for (const key of cellsAround(p, reach + CELL)) for (const polyline of this.wayCells.get(key) ?? []) candidates.add(polyline);
    const result: Array<{ polyline: number; distance: number }> = [];
    for (const polyline of candidates) {
      const distance = project(this.polylines[polyline], p).distance;
      if (distance <= reach) result.push({ polyline, distance });
    }
    return result.sort((a, b) => a.distance - b.distance || a.polyline - b.polyline);
  }

  /** The nodes within `reach` map pixels of `p`, nearest first. */
  nodesNear(p: Point, reach: number): Array<{ id: number; distance: number }> {
    const result: Array<{ id: number; distance: number }> = [];
    for (const key of cellsAround(p, reach)) {
      for (const node of this.nodeCells.get(key) ?? []) {
        const distance = Math.hypot(node.x - p.x, node.y - p.y);
        if (distance <= reach) result.push({ id: node.id, distance });
      }
    }
    return result.sort((a, b) => a.distance - b.distance || a.id - b.id);
  }

  private wayCell(key: string): number[] {
    return this.wayCells.get(key) ?? this.wayCells.set(key, []).get(key)!;
  }
}

/**
 * What a click at `at` docks to: the nearest node whose dot it hits, else the nearest way within
 * reach, else open ground. The map uses this both for the preview under the pointer and for the
 * click itself, so the two never disagree.
 */
export function snapTarget(d: AtlasDataset, index: NetworkIndex, at: Point, options: SnapOptions): SnapTarget {
  const node = index.nodesNear(at, options.maxHitPx / options.scale).find((n) => n.distance * options.scale <= options.hitPx(n.id));
  if (node) return { kind: 'node', node: node.id, at: nodePosition(d, node.id)!, via: null };
  for (const { polyline } of index.waysNear(at, options.wayPx / options.scale)) {
    const split = splitPoint(d, polyline, at);
    if (!split) continue;
    if ('node' in split) return { kind: 'node', node: split.node, at: nodePosition(d, split.node)!, via: polyline };
    return { kind: 'way', polyline, at: split.point };
  }
  return { kind: 'free', at };
}

/** The anchor a drawn way gets for a click at `click` that docked to `target`. */
export function snapAnchor(target: SnapTarget, click: Point): WayAnchor {
  if (target.kind === 'node') return { node: target.node };
  if (target.kind === 'way') return { way: target.polyline, x: click.x, y: click.y };
  return { x: click.x, y: click.y };
}

function cellKey(x: number, y: number): string {
  return `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
}

function cellsAround(p: Point, reach: number): string[] {
  const keys: string[] = [];
  for (let x = Math.floor((p.x - reach) / CELL); x <= Math.floor((p.x + reach) / CELL); x++) {
    for (let y = Math.floor((p.y - reach) / CELL); y <= Math.floor((p.y + reach) / CELL); y++) keys.push(`${x},${y}`);
  }
  return keys;
}
