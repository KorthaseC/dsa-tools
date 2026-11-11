import type { AtlasDataset, AtlasEdge, AtlasPlace, PlaceType, Point, WayType } from '../models/atlas.models';

/**
 * Edits of the Kartenpaket dataset as plain data. Everyone replays the same log in `seq` order on
 * the same base, so all editors end up with the same dataset; nothing but the log is stored.
 */
export type EditorOp =
  | { type: 'place.add'; name: string; placeType: EditablePlaceType; x: number; y: number }
  | { type: 'place.rename'; id: number; name: string }
  | { type: 'place.setType'; id: number; placeType: EditablePlaceType }
  /** Places and junctions alike. `dragWays` stretches the node's ways along like rubber bands. */
  | { type: 'node.move'; id: number; x: number; y: number; dragWays: boolean }
  /**
   * `keepAsJunction`: the place goes, its ways meet at an invisible junction instead (the place is
   * not on the map, the road is). `withWays`: the node and every way at it go.
   */
  | { type: 'node.remove'; id: number; mode: 'keepAsJunction' | 'withWays' }
  /** Stretches a way so both its ends sit on its nodes again. */
  | { type: 'way.reattach'; polyline: number }
  /**
   * Docks a junction onto a node (the two become one) or onto a way (split there by the junction).
   * Repairs a drawn way that ended just beside the way it was meant to join.
   */
  | { type: 'node.connect'; id: number; to: { node: number } | { way: number; x: number; y: number } }
  /**
   * A new way. `points` are the clicked points in between (flat x, y list); the ends are the
   * anchors. A river flows from `from` to `to`.
   */
  | { type: 'way.add'; from: WayAnchor; to: WayAnchor; way: DrawnWayType; points: number[] }
  /** Redraws a way between its two nodes; `points` run from node `from` to the other end. */
  | { type: 'way.reshape'; polyline: number; from: number; points: number[] }
  | { type: 'way.setType'; polyline: number; way: DrawnWayType }
  /** Rivers only: swaps upstream and downstream. */
  | { type: 'way.reverse'; polyline: number }
  | { type: 'way.remove'; polyline: number }
  /** Takes back an earlier change; the log is replayed without it. */
  | { type: 'revert'; seq: number };

/** The Kramer map has no water nodes; every other place type can be set. */
export type EditablePlaceType = Exclude<PlaceType, 'w'>;

/** Way types as they are drawn: a river is one way (`f`, flowing in drawing direction). */
export type DrawnWayType = Exclude<WayType, 'fr'>;

/**
 * Where a drawn way starts or ends: an existing node; a spot on an existing way, which is split
 * there by a new junction; or open ground, which gets a new junction.
 */
export type WayAnchor = { node: number } | { way: number; x: number; y: number } | { x: number; y: number };

export interface LoggedOp {
  seq: number;
  author: string;
  /** ISO time. */
  at: string;
  op: EditorOp;
}

/** One log line after replay: what it did, or why it could not. */
export interface ReplayEntry {
  seq: number;
  text: string;
  conflict: string | null;
  reverted: boolean;
}

export interface ReplayResult {
  dataset: AtlasDataset;
  entries: ReplayEntry[];
  /** Ids of the places added by `place.add`, by seq. */
  addedIds: Map<number, number>;
  /** Polyline ids of the ways added by `way.add`, by seq. */
  addedWays: Map<number, number>;
}

const SOURCE = 'kartenpaket-kramer';
/** Hand-made or hand-checked entries. */
const VERIFIED = { status: 'verified' as const, confidence: 1 };

export const PLACE_TYPE_LABELS: Readonly<Record<EditablePlaceType, string>> = {
  m: 'Metropole',
  c: 'Stadt',
  t: 'Kleinstadt',
  s: 'Dorf',
  v: 'Siedlung',
  l: 'Burg, Ruine, Ort',
};

export const DRAWN_WAY_LABELS: Readonly<Record<DrawnWayType, string>> = {
  r: 'Reichsstraße',
  l: 'Landstraße',
  s: 'Weg / Pfad',
  f: 'Fluss',
  m: 'Seeweg',
};

/** Ids one change may need, claimed before the replay. */
interface Reserved {
  place: number;
  /**
   * way.add: the new way, then the second halves of the ways split at its start and its end.
   * node.connect: the second half of the way it splits.
   */
  polylines: [number, number, number];
  /** Junctions at its start and its end. */
  junctions: [number, number];
}

/** A spot within this distance (map pixels, along the way) of a way's end docks to the end's node instead of splitting the way. */
const SPLIT_SNAP = 2;

/** Replays the log on the base dataset. The base is never modified. */
export function replay(base: AtlasDataset, log: readonly LoggedOp[]): ReplayResult {
  const reverted = new Set(log.flatMap((l) => (l.op.type === 'revert' ? [l.op.seq] : [])));
  // Every change claims its ids up front, even when reverted, so an id is never handed out twice.
  let place = Math.max(0, ...base.places.map((p) => p.id)) + 1;
  let polyline = Math.max(0, ...Object.keys(base.polylines).map(Number)) + 1;
  let junction = Math.max(99_999, ...base.junctions.map((j) => j.id)) + 1;
  const reserved = new Map<number, Reserved>();
  const addedIds = new Map<number, number>();
  const addedWays = new Map<number, number>();
  for (const l of log) {
    if (l.op.type === 'place.add') {
      reserved.set(l.seq, { place, polylines: [0, 0, 0], junctions: [0, 0] });
      addedIds.set(l.seq, place++);
    }
    if (l.op.type === 'way.add') {
      reserved.set(l.seq, { place: 0, polylines: [polyline, polyline + 1, polyline + 2], junctions: [junction++, junction++] });
      addedWays.set(l.seq, polyline);
      polyline += 3;
    }
    if (l.op.type === 'node.connect') reserved.set(l.seq, { place: 0, polylines: [polyline++, 0, 0], junctions: [0, 0] });
  }

  let dataset = base;
  const entries: ReplayEntry[] = [];
  for (const l of log) {
    const isReverted = reverted.has(l.seq);
    if (l.op.type === 'revert') {
      entries.push({ seq: l.seq, text: `Änderung #${l.op.seq} zurückgenommen`, conflict: null, reverted: false });
      continue;
    }
    const outcome = safeApply(dataset, l.op, reserved.get(l.seq));
    entries.push({ seq: l.seq, text: outcome.text, conflict: isReverted ? null : outcome.conflict, reverted: isReverted });
    if (!isReverted && !outcome.conflict) dataset = outcome.dataset;
  }
  return { dataset, entries, addedIds, addedWays };
}

interface Outcome {
  dataset: AtlasDataset;
  text: string;
  conflict: string | null;
}

/**
 * The log comes from the server and from other editors' builds: a change this build cannot read
 * (an op from a newer build, a broken entry) becomes a conflict instead of stopping the replay.
 */
function safeApply(d: AtlasDataset, op: Exclude<EditorOp, { type: 'revert' }>, ids: Reserved | undefined): Outcome {
  try {
    return apply(d, op, ids) ?? conflict(d, `Unbekannte Änderung (${String((op as { type?: unknown }).type)})`, 'Dieser Editor kennt sie nicht');
  } catch {
    return conflict(d, `Änderung ${String((op as { type?: unknown }).type)}`, 'Eintrag nicht lesbar');
  }
}

function apply(d: AtlasDataset, op: Exclude<EditorOp, { type: 'revert' }>, ids: Reserved | undefined): Outcome {
  switch (op.type) {
    case 'place.add': {
      const name = op.name.trim();
      const text = `Ort „${name}“ (${PLACE_TYPE_LABELS[op.placeType]}) angelegt`;
      if (!name) return conflict(d, text, 'Name fehlt');
      const place: AtlasPlace = { id: ids!.place, name, x: round(op.x), y: round(op.y), type: op.placeType, searchable: true, source: SOURCE, ...VERIFIED };
      return ok({ ...d, places: [...d.places, place] }, text);
    }
    case 'place.rename': {
      const place = d.places.find((p) => p.id === op.id);
      const name = op.name.trim();
      const text = `${label(d, op.id)} umbenannt in „${name}“`;
      if (!place) return conflict(d, text, missing(op.id));
      if (!name) return conflict(d, text, 'Name fehlt');
      // A name makes an unnamed routing place a real, searchable one.
      return ok(updatePlace(d, op.id, { name, searchable: true, ...VERIFIED }), text);
    }
    case 'place.setType': {
      const text = `${label(d, op.id)}: Typ ${PLACE_TYPE_LABELS[op.placeType]}`;
      if (!d.places.some((p) => p.id === op.id)) return conflict(d, text, missing(op.id));
      return ok(updatePlace(d, op.id, { type: op.placeType, ...VERIFIED }), text);
    }
    case 'node.move': {
      const text = `${label(d, op.id)} verschoben${op.dragWays ? ', Wege mitgezogen' : ''}`;
      const from = nodePosition(d, op.id);
      if (!from) return conflict(d, text, missing(op.id));
      const to = { x: round(op.x), y: round(op.y) };
      return ok(op.dragWays ? moveWithWays(d, op.id, to) : moveNode(d, op.id, to), text);
    }
    case 'node.remove': {
      const edges = d.connections[op.id] ?? [];
      const isPlace = d.places.some((p) => p.id === op.id);
      const keep = op.mode === 'keepAsJunction' && isPlace && edges.length > 0;
      const text = keep
        ? `${label(d, op.id)} entfernt, Wege bleiben über eine Kreuzung`
        : `${label(d, op.id)} entfernt${edges.length ? ` samt ${edges.length} ${edges.length === 1 ? 'Weg' : 'Wegen'}` : ''}`;
      const at = nodePosition(d, op.id);
      if (!at) return conflict(d, text, missing(op.id));
      if (keep) {
        // Same id: every connection stays valid, only the node stops being a place.
        return ok({ ...d, places: d.places.filter((p) => p.id !== op.id), junctions: [...d.junctions, { id: op.id, x: at.x, y: at.y, source: SOURCE, ...VERIFIED }] }, text);
      }
      return ok(removeWays(removeNode(d, op.id), new Set(edges.map((e) => e.polyline))), text);
    }
    case 'way.reattach': {
      const text = `${wayLabel(d, op.polyline)}: Enden an die Orte angeschlossen`;
      const ends = orientedEnds(d, op.polyline);
      if (!ends) return conflict(d, text, missingWay(op.polyline));
      const [first, last] = ends.map((id) => nodePosition(d, id)!);
      return ok(setPolyline(d, op.polyline, stretch(stretch(d.polylines[op.polyline], 'start', first), 'end', last)), text);
    }
    case 'node.connect': {
      const text = `${label(d, op.id)} angeschlossen an ${'node' in op.to ? label(d, op.to.node) : typedWayLabel(d, op.to.way)}`;
      if (!d.junctions.some((j) => j.id === op.id)) return conflict(d, text, d.places.some((p) => p.id === op.id) ? 'Nur eine Kreuzung lässt sich anschließen' : missing(op.id));
      const merge = (node: number) => {
        const merged = mergeInto(d, op.id, node);
        return typeof merged === 'string' ? conflict(d, text, merged) : ok(merged, text);
      };
      if ('node' in op.to) return merge(op.to.node);
      const ends = wayEnds(d, op.to.way);
      if (!ends) return conflict(d, text, missingWay(op.to.way));
      if (ends.includes(op.id)) return conflict(d, text, 'Die Kreuzung liegt schon an diesem Weg');
      const split = splitPoint(d, op.to.way, op.to)!;
      if ('node' in split) return merge(split.node);
      const at = { x: round(split.point.x), y: round(split.point.y) };
      const result = splitWay(moveWithWays(d, op.id, at), op.to.way, at, op.id, ids!.polylines[0]);
      if ('conflict' in result) return conflict(d, text, result.conflict);
      // Rounding may have put the spot onto an end of the way after all.
      return result.node === op.id ? ok(result.dataset, text) : merge(result.node);
    }
    case 'way.add': {
      const text = `${DRAWN_WAY_LABELS[op.way]} gezeichnet`;
      const [main, splitStart, splitEnd] = ids!.polylines;
      const start = resolveAnchor(d, op.from, [], ids!.junctions[0], splitStart);
      if ('conflict' in start) return conflict(d, text, start.conflict);
      // The end may lie on the way just split at the start: then either half can be the one it is on.
      const halves = 'way' in op.from ? [splitStart] : [];
      const end = resolveAnchor(start.dataset, op.to, halves, ids!.junctions[1], splitEnd);
      if ('conflict' in end) return conflict(d, text, end.conflict);
      if (start.node === end.node) return conflict(d, text, 'Anfang und Ende sind derselbe Knoten');
      let next = end.dataset;
      const a = nodePosition(next, start.node)!;
      const b = nodePosition(next, end.node)!;
      const flat = [a.x, a.y, ...op.points.map(round), b.x, b.y];
      const length = round(flatLength(flat));
      const forward: AtlasEdge = { to: end.node, polyline: main, length, way: op.way, source: SOURCE, ...VERIFIED };
      const backward: AtlasEdge = { ...forward, to: start.node, way: op.way === 'f' ? 'fr' : op.way };
      next = addEdge(addEdge(next, start.node, forward), end.node, backward);
      // A junction made for this way is named after what it docks to, so the log says whether the way got connected.
      const endLabel = (anchor: WayAnchor, node: number) => {
        if (!ids!.junctions.includes(node)) return label(next, node);
        return 'way' in anchor ? `Kreuzung an ${typedWayLabel(d, anchor.way)}` : `freies Ende (Kreuzung #${node})`;
      };
      return ok({ ...next, polylines: { ...next.polylines, [main]: flat } }, `${text}: ${endLabel(op.from, start.node)} – ${endLabel(op.to, end.node)}`);
    }
    case 'way.reshape': {
      const text = `${wayLabel(d, op.polyline)}: Verlauf neu gezeichnet`;
      const ends = wayEnds(d, op.polyline);
      if (!ends) return conflict(d, text, missingWay(op.polyline));
      if (!ends.includes(op.from)) return conflict(d, text, `#${op.from} ist kein Ende dieses Wegs`);
      const a = nodePosition(d, op.from)!;
      const b = nodePosition(d, ends[0] === op.from ? ends[1] : ends[0])!;
      const next = setPolyline(d, op.polyline, [a.x, a.y, ...op.points.map(round), b.x, b.y]);
      return ok(patchEdges(next, op.polyline, () => VERIFIED), text);
    }
    case 'way.setType': {
      const text = `${wayLabel(d, op.polyline)}: jetzt ${DRAWN_WAY_LABELS[op.way]}`;
      const ends = orientedEnds(d, op.polyline);
      if (!ends) return conflict(d, text, missingWay(op.polyline));
      const isRiver = d.connections[ends[0]].some((e) => e.polyline === op.polyline && (e.way === 'f' || e.way === 'fr'));
      return ok(
        patchEdges(d, op.polyline, (edge, from) => {
          // A river keeps its direction; a way that becomes one flows the way it is drawn.
          if (op.way !== 'f') return { way: op.way, ...VERIFIED };
          if (isRiver) return VERIFIED;
          return { way: from === ends[0] ? 'f' : 'fr', ...VERIFIED };
        }),
        text
      );
    }
    case 'way.reverse': {
      const text = `${wayLabel(d, op.polyline)}: Fließrichtung umgekehrt`;
      if (!d.polylines[op.polyline]) return conflict(d, text, missingWay(op.polyline));
      const edge = Object.values(d.connections)
        .flat()
        .find((e) => e.polyline === op.polyline);
      if (edge?.way !== 'f' && edge?.way !== 'fr') return conflict(d, text, 'Nur ein Fluss hat eine Fließrichtung');
      return ok(
        patchEdges(d, op.polyline, (e) => ({ way: e.way === 'f' ? 'fr' : 'f', ...VERIFIED })),
        text
      );
    }
    case 'way.remove': {
      const text = `${wayLabel(d, op.polyline)} entfernt`;
      if (!d.polylines[op.polyline]) return conflict(d, text, missingWay(op.polyline));
      return ok(removeWays(d, new Set([op.polyline])), text);
    }
  }
}

/** Position of a place or junction. */
export function nodePosition(d: AtlasDataset, id: number): Point | null {
  const node = d.places.find((p) => p.id === id) ?? d.junctions.find((j) => j.id === id);
  return node ? { x: node.x, y: node.y } : null;
}

/** The two nodes a way connects, or null if it does not exist. */
export function wayEnds(d: AtlasDataset, polyline: number): [number, number] | null {
  for (const [key, edges] of Object.entries(d.connections)) {
    const edge = edges.find((e) => e.polyline === polyline);
    if (edge) return [Number(key), edge.to];
  }
  return null;
}

/** The way's nodes in the order its polyline runs: the pairing of ends and nodes with the smaller gaps. */
export function orientedEnds(d: AtlasDataset, polyline: number): [number, number] | null {
  const ends = wayEnds(d, polyline);
  const flat = d.polylines[polyline];
  if (!ends || !flat) return null;
  const [a, b] = ends.map((id) => nodePosition(d, id)!);
  const n = flat.length;
  const straight = Math.hypot(flat[0] - a.x, flat[1] - a.y) + Math.hypot(flat[n - 2] - b.x, flat[n - 1] - b.y);
  const crossed = Math.hypot(flat[0] - b.x, flat[1] - b.y) + Math.hypot(flat[n - 2] - a.x, flat[n - 1] - a.y);
  return straight <= crossed ? ends : [ends[1], ends[0]];
}

/** The node an anchor stands for, creating a junction (and splitting a way) where needed. */
function resolveAnchor(
  d: AtlasDataset,
  anchor: WayAnchor,
  alsoOn: number[],
  junction: number,
  secondHalf: number
): { dataset: AtlasDataset; node: number } | { conflict: string } {
  if ('node' in anchor) return nodePosition(d, anchor.node) ? { dataset: d, node: anchor.node } : { conflict: missing(anchor.node) };
  const at = { x: round(anchor.x), y: round(anchor.y) };
  if (!('way' in anchor)) return { dataset: { ...d, junctions: [...d.junctions, { id: junction, ...at, source: SOURCE, ...VERIFIED }] }, node: junction };
  const candidates = [anchor.way, ...alsoOn].filter((p) => d.polylines[p]);
  if (!candidates.length) return { conflict: missingWay(anchor.way) };
  const target = candidates.reduce((best, p) => (project(d.polylines[p], at).distance < project(d.polylines[best], at).distance ? p : best));
  return splitWay(d, target, at, junction, secondHalf);
}

/**
 * Where a way gets split for a spot near it: the point of its course nearest to `at` — or, that
 * close to one of its ends, the end's node (no split). Null if the way does not exist.
 */
export function splitPoint(d: AtlasDataset, polyline: number, at: Point): { node: number } | { point: Point; segment: number; along: number; total: number } | null {
  const ends = orientedEnds(d, polyline);
  if (!ends) return null;
  const flat = d.polylines[polyline];
  const hit = project(flat, at);
  const total = flatLength(flat);
  if (hit.along <= SPLIT_SNAP) return { node: ends[0] };
  if (total - hit.along <= SPLIT_SNAP) return { node: ends[1] };
  return { point: hit.point, segment: hit.segment, along: hit.along, total };
}

/**
 * Splits a way at the point of its course nearest to `at` by a junction — a new one, or an
 * existing one that is moved there and keeps its other ways: the old polyline keeps the first
 * part, `secondHalf` gets the rest. Directions (rivers) and the stored length carry over. Near an
 * end the way is not split; that end's node is used.
 */
function splitWay(d: AtlasDataset, polyline: number, at: Point, junction: number, secondHalf: number): { dataset: AtlasDataset; node: number } | { conflict: string } {
  const ends = orientedEnds(d, polyline);
  if (!ends) return { conflict: missingWay(polyline) };
  const [startNode, endNode] = ends;
  if (startNode === endNode) return { conflict: 'Ein Rundweg lässt sich hier nicht teilen' };
  const flat = d.polylines[polyline];
  const hit = splitPoint(d, polyline, at)!;
  if ('node' in hit) return { dataset: d, node: hit.node };
  const total = hit.total;

  const x = round(hit.point.x);
  const y = round(hit.point.y);
  const first = [...flat.slice(0, (hit.segment + 1) * 2), x, y];
  const second = [x, y, ...flat.slice((hit.segment + 1) * 2)];
  const forward = d.connections[startNode].find((e) => e.polyline === polyline)!;
  const backward = d.connections[endNode].find((e) => e.polyline === polyline)!;
  const firstLength = round(forward.length * (hit.along / total));
  const secondLength = round(forward.length - firstLength);

  const connections = { ...d.connections };
  connections[startNode] = connections[startNode].map((e) => (e.polyline === polyline ? { ...e, to: junction, length: firstLength } : e));
  connections[endNode] = connections[endNode].map((e) => (e.polyline === polyline ? { ...e, to: junction, polyline: secondHalf, length: secondLength } : e));
  connections[junction] = [
    ...(d.connections[junction] ?? []),
    { ...backward, to: startNode, polyline, length: firstLength },
    { ...forward, to: endNode, polyline: secondHalf, length: secondLength },
  ];
  const exists = d.junctions.some((j) => j.id === junction);
  return {
    dataset: {
      ...d,
      connections,
      polylines: { ...d.polylines, [polyline]: first, [secondHalf]: second },
      junctions: exists ? d.junctions.map((j) => (j.id === junction ? { ...j, x, y, ...VERIFIED } : j)) : [...d.junctions, { id: junction, x, y, source: SOURCE, ...VERIFIED }],
    },
    node: junction,
  };
}

/** The point of a polyline nearest to `p`: which segment, how far along the line, how far away. */
export function project(flat: number[], p: Point): { point: Point; segment: number; along: number; distance: number } {
  let best = { point: { x: flat[0], y: flat[1] }, segment: 0, along: 0, distance: Infinity };
  let walked = 0;
  for (let i = 0; i + 3 < flat.length; i += 2) {
    const ax = flat[i];
    const ay = flat[i + 1];
    const dx = flat[i + 2] - ax;
    const dy = flat[i + 3] - ay;
    const len = Math.hypot(dx, dy);
    const t = len ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (len * len))) : 0;
    const point = { x: ax + t * dx, y: ay + t * dy };
    const distance = Math.hypot(p.x - point.x, p.y - point.y);
    if (distance < best.distance) best = { point, segment: i / 2, along: walked + t * len, distance };
    walked += len;
  }
  return best;
}

/** Stretches the end of a way that sat at `from` over to `to` (both ends for a way that starts and ends there). */
function stretchEndAt(d: AtlasDataset, polyline: number, from: Point, to: Point): AtlasDataset {
  const flat = d.polylines[polyline];
  if (!flat || flat.length < 4) return d;
  const n = flat.length;
  const toFirst = Math.hypot(flat[0] - from.x, flat[1] - from.y);
  const toLast = Math.hypot(flat[n - 2] - from.x, flat[n - 1] - from.y);
  let next = flat;
  if (toFirst <= toLast) next = stretch(next, 'start', to);
  if (toLast <= toFirst) next = stretch(next, 'end', to);
  return setPolyline(d, polyline, next);
}

/**
 * Moves one end of a course to `to` like a rubber band: every point shifts by the end's offset,
 * weighted by how close it lies to that end along the line — the far end stays put, the course
 * keeps its shape instead of getting a kink at the moved end.
 */
export function stretch(flat: number[], end: 'start' | 'end', to: Point): number[] {
  const n = flat.length;
  const ex = end === 'start' ? flat[0] : flat[n - 2];
  const ey = end === 'start' ? flat[1] : flat[n - 1];
  const dx = to.x - ex;
  const dy = to.y - ey;
  const total = flatLength(flat);
  const next = [...flat];
  let walked = 0;
  for (let k = 0; k < n / 2; k++) {
    const i = end === 'start' ? k * 2 : n - 2 - k * 2;
    if (k > 0) {
      const j = end === 'start' ? i - 2 : i + 2;
      walked += Math.hypot(flat[i] - flat[j], flat[i + 1] - flat[j + 1]);
    }
    const weight = total ? 1 - walked / total : k === 0 ? 1 : 0;
    next[i] = round(flat[i] + dx * weight);
    next[i + 1] = round(flat[i + 1] + dy * weight);
  }
  // The end lands exactly on its target, whatever the rounding did.
  if (end === 'start') [next[0], next[1]] = [to.x, to.y];
  else [next[n - 2], next[n - 1]] = [to.x, to.y];
  return next;
}

/** Replaces a way's drawn course and scales its stored length with the drawn one. */
function setPolyline(d: AtlasDataset, polyline: number, next: number[]): AtlasDataset {
  const ratio = flatLength(next) / (flatLength(d.polylines[polyline]) || 1);
  return { ...patchEdges(d, polyline, (edge) => ({ length: round(edge.length * ratio) })), polylines: { ...d.polylines, [polyline]: next } };
}

/** Changes both directions of a way; `patch` sees each edge and the node it leaves from. */
function patchEdges(d: AtlasDataset, polyline: number, patch: (edge: AtlasEdge, from: number) => Partial<AtlasEdge>): AtlasDataset {
  const connections: AtlasDataset['connections'] = {};
  for (const [key, edges] of Object.entries(d.connections)) {
    connections[key] = edges.some((e) => e.polyline === polyline) ? edges.map((e) => (e.polyline === polyline ? { ...e, ...patch(e, Number(key)) } : e)) : edges;
  }
  return { ...d, connections };
}

function addEdge(d: AtlasDataset, from: number, edge: AtlasEdge): AtlasDataset {
  return { ...d, connections: { ...d.connections, [from]: [...(d.connections[from] ?? []), edge] } };
}

/** Moves a node and stretches its ways along. */
function moveWithWays(d: AtlasDataset, id: number, to: Point): AtlasDataset {
  const from = nodePosition(d, id)!;
  let next = moveNode(d, id, to);
  for (const edge of d.connections[id] ?? []) next = stretchEndAt(next, edge.polyline, from, to);
  return next;
}

/**
 * Junction `junction` becomes node `node`: its ways are stretched over and attached there, the
 * junction goes. Returns why not, if it cannot.
 */
function mergeInto(d: AtlasDataset, junction: number, node: number): AtlasDataset | string {
  if (junction === node) return 'Die Kreuzung ist schon dort';
  const at = nodePosition(d, node);
  if (!at) return missing(node);
  const edges = d.connections[junction] ?? [];
  if (edges.some((e) => e.to === node)) return `${label(d, junction)} ist schon direkt mit ${label(d, node)} verbunden`;
  const moved = moveWithWays(d, junction, at);
  const connections = { ...moved.connections };
  for (const edge of moved.connections[junction] ?? []) {
    connections[edge.to] = connections[edge.to].map((e) => (e.to === junction && e.polyline === edge.polyline ? { ...e, to: node } : e));
  }
  connections[node] = [...(connections[node] ?? []), ...(moved.connections[junction] ?? [])];
  delete connections[junction];
  return removeNode({ ...moved, connections }, junction);
}

function moveNode(d: AtlasDataset, id: number, to: Point): AtlasDataset {
  if (d.places.some((p) => p.id === id)) return updatePlace(d, id, { ...to, ...VERIFIED });
  return { ...d, junctions: d.junctions.map((j) => (j.id === id ? { ...j, ...to, ...VERIFIED } : j)) };
}

function removeNode(d: AtlasDataset, id: number): AtlasDataset {
  return { ...d, places: d.places.filter((p) => p.id !== id), junctions: d.junctions.filter((j) => j.id !== id) };
}

function removeWays(d: AtlasDataset, polylines: Set<number>): AtlasDataset {
  const connections: AtlasDataset['connections'] = {};
  for (const [key, edges] of Object.entries(d.connections)) {
    const kept = edges.filter((e) => !polylines.has(e.polyline));
    if (kept.length) connections[key] = kept;
  }
  const remaining = Object.fromEntries(Object.entries(d.polylines).filter(([key]) => !polylines.has(Number(key))));
  return { ...d, connections, polylines: remaining };
}

function updatePlace(d: AtlasDataset, id: number, patch: Partial<AtlasPlace>): AtlasDataset {
  return { ...d, places: d.places.map((p) => (p.id === id ? { ...p, ...patch } : p)) };
}

function label(d: AtlasDataset, id: number): string {
  const place = d.places.find((p) => p.id === id);
  if (place?.searchable) return `„${place.name}“`;
  if (place) return `Unbenannter Knoten #${id}`;
  return d.junctions.some((j) => j.id === id) ? `Kreuzung #${id}` : `#${id}`;
}

function wayLabel(d: AtlasDataset, polyline: number): string {
  const ends = wayEnds(d, polyline);
  return ends ? `Weg ${label(d, ends[0])} – ${label(d, ends[1])}` : `Weg #${polyline}`;
}

/** e.g. Landstraße „Waldfang“ – „Untergras“. */
function typedWayLabel(d: AtlasDataset, polyline: number): string {
  const ends = wayEnds(d, polyline);
  if (!ends) return `Weg #${polyline}`;
  const way = d.connections[ends[0]].find((e) => e.polyline === polyline)!.way;
  return `${DRAWN_WAY_LABELS[way === 'fr' ? 'f' : way]} ${label(d, ends[0])} – ${label(d, ends[1])}`;
}

function missing(id: number): string {
  return `#${id} gibt es nicht (mehr)`;
}

function missingWay(polyline: number): string {
  return `Weg #${polyline} gibt es nicht (mehr)`;
}

function ok(dataset: AtlasDataset, text: string): Outcome {
  return { dataset, text, conflict: null };
}

function conflict(dataset: AtlasDataset, text: string, reason: string): Outcome {
  return { dataset, text, conflict: reason };
}

export function flatLength(flat: number[]): number {
  let sum = 0;
  for (let i = 2; i + 1 < flat.length; i += 2) sum += Math.hypot(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
  return sum;
}

function round(v: number): number {
  return Math.round(v * 10) / 10;
}
