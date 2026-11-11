import { AtlasGraph, AtlasPlace, Point, WayType } from '../models/atlas.models';
import { orientPolyline } from '../routing/graph';

/** A drawn way between two graph nodes. Rivers carry `f` for both directions here. */
export interface WayPiece {
  polyline: number;
  a: number;
  b: number;
  way: WayType;
  /** Map pixels. */
  length: number;
  /** Rivers only: the node the river flows away from. */
  upstream?: number;
}

/** Every drawn way by polyline id, and the ways meeting at each node. */
export interface WayIndex {
  pieces: Map<number, WayPiece>;
  atNode: Map<number, number[]>;
}

/** One stretch of a course, in course order. */
export interface WaySection {
  polyline: number;
  from: number;
  to: number;
  length: number;
}

/**
 * The continuous run of one way type a clicked stretch belongs to — "the Reichsstraße from
 * Perricum to Gareth". The module stores ways only between neighbouring nodes and without names,
 * so the run is reconstructed: at every node it continues on the way of the same type that bends
 * least, and ends where no such way continues. Rivers run in flow direction.
 */
export interface WayCourse {
  way: WayType;
  sections: WaySection[];
  /** Index of the clicked stretch in `sections`. */
  selected: number;
  /** Map pixels. */
  length: number;
}

/** Sharpest bend still taken as "the same way": beyond it the way ends (or turns off) here. */
const MAX_TURN = (70 * Math.PI) / 180;
/** How far into a way its direction is measured, to look past the wiggles near a node. */
const DIRECTION_REACH = 30;

export function buildWayIndex(graph: AtlasGraph): WayIndex {
  const pieces = new Map<number, WayPiece>();
  const atNode = new Map<number, number[]>();
  for (const [from, edges] of graph.adjacency) {
    for (const edge of edges) {
      if (pieces.has(edge.polyline)) continue;
      const river = edge.way === 'f' || edge.way === 'fr';
      pieces.set(edge.polyline, {
        polyline: edge.polyline,
        a: from,
        b: edge.to,
        way: river ? 'f' : edge.way,
        length: edge.length,
        // `f` is the downstream direction of an edge.
        ...(river ? { upstream: edge.way === 'f' ? from : edge.to } : {}),
      });
      for (const node of [from, edge.to]) atNode.set(node, [...(atNode.get(node) ?? []), edge.polyline]);
    }
  }
  return { pieces, atNode };
}

/**
 * Follows the way of the clicked polyline in both directions. Sea routes end at every port
 * (searchable place), as a "course" across the sea would chain unrelated crossings.
 */
export function traceWay(index: WayIndex, graph: AtlasGraph, places: ReadonlyMap<number, AtlasPlace>, polyline: number): WayCourse | null {
  const start = index.pieces.get(polyline);
  if (!start) return null;
  const visited = new Set([polyline]);
  const stopsAt = (node: number) => start.way === 'm' && !!places.get(node)?.searchable;

  const follow = (piece: WayPiece, from: number): WaySection[] => {
    const sections: WaySection[] = [];
    let current = piece;
    let node = other(current, from);
    while (!stopsAt(node)) {
      const arriving = direction(graph, current, node);
      const flowsDown = current.upstream === undefined ? null : current.upstream !== node;
      let best: WayPiece | null = null;
      let bestTurn = MAX_TURN;
      for (const id of index.atNode.get(node) ?? []) {
        const candidate = index.pieces.get(id)!;
        if (visited.has(id) || candidate.way !== start.way) continue;
        // A river does not turn upstream into a tributary while following the flow, and vice versa.
        if (flowsDown !== null && (candidate.upstream === node) !== flowsDown) continue;
        const leaving = direction(graph, candidate, node);
        const turn = Math.acos(Math.max(-1, Math.min(1, -(arriving.x * leaving.x + arriving.y * leaving.y))));
        if (turn < bestTurn) {
          bestTurn = turn;
          best = candidate;
        }
      }
      if (!best) break;
      visited.add(best.polyline);
      sections.push({ polyline: best.polyline, from: node, to: other(best, node), length: best.length });
      current = best;
      node = other(best, node);
    }
    return sections;
  };

  const forward = follow(start, start.a);
  const backward = follow(start, start.b).map(reverseSection).reverse();
  let sections = [...backward, { polyline, from: start.a, to: start.b, length: start.length }, ...forward];
  let selected = backward.length;
  // Rivers read from the source towards the mouth.
  if (start.upstream === start.b) {
    sections = sections.map(reverseSection).reverse();
    selected = sections.length - 1 - selected;
  }
  return { way: start.way, sections, selected, length: sections.reduce((sum, s) => sum + s.length, 0) };
}

/** The drawn line of the sections, in course order. */
export function sectionPoints(graph: AtlasGraph, sections: readonly WaySection[]): Point[] {
  const points: Point[] = [];
  for (const section of sections) {
    const from = graph.positions.get(section.from)!;
    const line = graph.polylines.get(section.polyline) ?? [from, graph.positions.get(section.to)!];
    const oriented = orientPolyline(line, from);
    points.push(...(points.length ? oriented.slice(1) : oriented));
  }
  return points;
}

/** Nodes of a course in order, both ends included. */
export function courseNodes(course: WayCourse): number[] {
  return course.sections.length ? [course.sections[0].from, ...course.sections.map((s) => s.to)] : [];
}

function other(piece: WayPiece, node: number): number {
  return piece.a === node ? piece.b : piece.a;
}

function reverseSection(s: WaySection): WaySection {
  return { ...s, from: s.to, to: s.from };
}

/** Unit vector pointing from `node` into the piece, measured a little way in. */
function direction(graph: AtlasGraph, piece: WayPiece, node: number): Point {
  const origin = graph.positions.get(node)!;
  const line = orientPolyline(graph.polylines.get(piece.polyline) ?? [origin, graph.positions.get(other(piece, node))!], origin);
  let target = line[line.length - 1];
  let travelled = 0;
  for (let i = 1; i < line.length; i++) {
    travelled += Math.hypot(line[i].x - line[i - 1].x, line[i].y - line[i - 1].y);
    if (travelled >= DIRECTION_REACH) {
      target = line[i];
      break;
    }
  }
  const dx = target.x - line[0].x;
  const dy = target.y - line[0].y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
}
