import type { AtlasDataset, Point, WayType } from '../models/atlas.models';
import { indexNodes, indexWays } from './network';
import { NetworkIndex } from './network-index';
import { nodePosition, splitPoint, type EditorOp } from './ops';
import { foldName } from '../geo/place-search';

/** A way end further than this from its node counts as detached (map pixels). */
export const DETACHED_PX = 3;
/** Two places closer than this are probably one place twice (map pixels). */
const DUPLICATE_PX = 3;
/** Places of the same name closer than this are probably one place twice (map pixels). */
const SAME_NAME_PX = 100;
/** Two ways closer than this run side by side (map pixels)… */
const OVERLAP_PX = 6;
/** …and count as doubled once they do so over this length (map pixels). */
const OVERLAP_MIN_PX = 40;
/** Ways meeting at a node naturally run close near it; this much at each end is not compared. */
const OVERLAP_END_PX = 15;
/** A junction at a dead end this close to another way or node was probably meant to dock there (map pixels). */
const NEAR_MISS_PX = 10;
const SAMPLE_PX = 4;
const GRID_PX = 32;

export type FindingKind = 'detached' | 'cut-land' | 'cut-all' | 'duplicate-place' | 'duplicate-way' | 'overlap' | 'near-miss' | 'orphan-junction' | 'dead-end' | 'isolated';

export interface Finding {
  kind: FindingKind;
  text: string;
  /** What to select and show when the finding is clicked. */
  target: { kind: 'node'; id: number } | { kind: 'way'; polyline: number };
  at: Point;
  /** A one-click repair, where there is an obvious one. */
  fix?: { label: string; op: EditorOp };
}

/** Group headings, most urgent first; `severity` decides the colour. */
export const FINDING_GROUPS: ReadonlyArray<{ kind: FindingKind; title: string; severity: 'error' | 'warn' | 'info' }> = [
  { kind: 'detached', title: 'Weg endet neben seinem Ort', severity: 'error' },
  { kind: 'cut-all', title: 'Gar nicht mehr erreichbar (gegenüber der Basis)', severity: 'error' },
  { kind: 'cut-land', title: 'Über Land nicht mehr erreichbar (gegenüber der Basis)', severity: 'warn' },
  { kind: 'duplicate-place', title: 'Ort doppelt?', severity: 'warn' },
  { kind: 'duplicate-way', title: 'Weg doppelt?', severity: 'warn' },
  { kind: 'overlap', title: 'Wege verlaufen nebeneinander', severity: 'warn' },
  { kind: 'near-miss', title: 'Wegende knapp neben Weg oder Ort', severity: 'warn' },
  { kind: 'orphan-junction', title: 'Kreuzung ohne Weg', severity: 'warn' },
  { kind: 'dead-end', title: 'Kreuzung als Sackgasse', severity: 'info' },
  { kind: 'isolated', title: 'Ort ohne Weg', severity: 'info' },
];

const LAND: ReadonlySet<WayType> = new Set(['r', 'l', 's']);

/**
 * Everything in the network that needs a look. Reachability is compared with the base: a place
 * that could be reached before the edits and no longer can is reported, places that were never
 * connected are not.
 */
export function checkNetwork(base: AtlasDataset, current: AtlasDataset): Finding[] {
  const nodes = indexNodes(current);
  const ways = indexWays(current);
  const name = (id: number) => {
    const node = nodes.get(id);
    if (!node) return `#${id}`;
    if (node.kind === 'place') return node.place!.name;
    return node.kind === 'junction' ? `Kreuzung #${id}` : `Unbenannter Knoten #${id}`;
  };
  const wayName = (polyline: number) => {
    const way = ways.get(polyline)!;
    return `${name(way.from)} – ${name(way.to)}`;
  };
  let networkIndex: NetworkIndex | null = null;
  const index = () => (networkIndex ??= new NetworkIndex(current.polylines, nodes.values()));
  const findings: Finding[] = [];

  // Way ends that left their node.
  for (const way of ways.values()) {
    const flat = current.polylines[way.polyline];
    const a = nodes.get(way.from);
    const b = nodes.get(way.to);
    if (!flat || !a || !b) continue;
    const n = flat.length;
    const first = { x: flat[0], y: flat[1] };
    const last = { x: flat[n - 2], y: flat[n - 1] };
    const gap = Math.min(Math.max(dist(first, a), dist(last, b)), Math.max(dist(first, b), dist(last, a)));
    if (gap > DETACHED_PX) {
      findings.push({
        kind: 'detached',
        text: `${name(way.from)} – ${name(way.to)}: ${Math.round(gap)} px Abstand`,
        target: { kind: 'way', polyline: way.polyline },
        at: gap === dist(first, a) || gap === dist(first, b) ? first : last,
        fix: { label: 'Enden anschließen', op: { type: 'way.reattach', polyline: way.polyline } },
      });
    }
  }

  // Degree per node (drawn ways, not directions).
  const degree = new Map<number, number>();
  for (const way of ways.values()) {
    degree.set(way.from, (degree.get(way.from) ?? 0) + 1);
    degree.set(way.to, (degree.get(way.to) ?? 0) + 1);
  }
  for (const node of nodes.values()) {
    const d = degree.get(node.id) ?? 0;
    if (node.kind === 'junction' && d === 0) {
      findings.push({
        kind: 'orphan-junction',
        text: `Kreuzung #${node.id}`,
        target: { kind: 'node', id: node.id },
        at: node,
        fix: { label: 'Entfernen', op: { type: 'node.remove', id: node.id, mode: 'withWays' } },
      });
    } else if (node.kind === 'junction' && d === 1) {
      const miss = nearMiss(current, index(), ways, node.id);
      if (miss) {
        findings.push({
          kind: 'near-miss',
          text: `Kreuzung #${node.id}: ${Math.round(miss.distance)} px neben ${'node' in miss.to ? name(miss.to.node) : wayName(miss.to.way)}`,
          target: { kind: 'node', id: node.id },
          at: node,
          fix: { label: 'Anschließen', op: { type: 'node.connect', id: node.id, to: miss.to } },
        });
      } else findings.push({ kind: 'dead-end', text: `Kreuzung #${node.id}`, target: { kind: 'node', id: node.id }, at: node });
    } else if (node.kind === 'place' && d === 0) {
      findings.push({ kind: 'isolated', text: node.place!.name, target: { kind: 'node', id: node.id }, at: node });
    }
  }

  // Duplicates: places on the same spot or with the same name close by; two ways of one type between the same nodes.
  const places = [...nodes.values()].filter((n) => n.kind !== 'junction');
  for (let i = 0; i < places.length; i++) {
    for (let j = i + 1; j < places.length; j++) {
      const a = places[i];
      const b = places[j];
      const d = dist(a, b);
      if (d > SAME_NAME_PX) continue;
      const sameName = a.kind === 'place' && b.kind === 'place' && foldName(a.place!.name) === foldName(b.place!.name);
      if (d <= DUPLICATE_PX || sameName) {
        findings.push({ kind: 'duplicate-place', text: `${name(a.id)} / ${name(b.id)} (${Math.round(d)} px)`, target: { kind: 'node', id: b.id }, at: b });
      }
    }
  }
  const seenPairs = new Map<string, number>();
  for (const way of ways.values()) {
    const key = `${Math.min(way.from, way.to)}-${Math.max(way.from, way.to)}-${way.way === 'fr' ? 'f' : way.way}`;
    const other = seenPairs.get(key);
    if (other === undefined) seenPairs.set(key, way.polyline);
    else findings.push({ kind: 'duplicate-way', text: `${name(way.from)} – ${name(way.to)} (Wege #${other} und #${way.polyline})`, target: { kind: 'way', polyline: way.polyline }, at: nodes.get(way.from)! });
  }

  // Ways of one kind running side by side: one of them is usually a doubled or misplaced copy.
  for (const { a, b, length } of overlaps(current, ways)) {
    const wa = ways.get(a)!;
    const wb = ways.get(b)!;
    const sameEnds = (wa.from === wb.from && wa.to === wb.to) || (wa.from === wb.to && wa.to === wb.from);
    if (sameEnds) continue; // already a 'duplicate-way'
    const flat = current.polylines[a];
    const mid = { x: flat[Math.floor(flat.length / 4) * 2], y: flat[Math.floor(flat.length / 4) * 2 + 1] };
    findings.push({
      kind: 'overlap',
      text: `${name(wa.from)} – ${name(wa.to)} neben ${name(wb.from)} – ${name(wb.to)} (${Math.round(length)} px)`,
      target: { kind: 'way', polyline: a },
      at: mid,
    });
  }

  // Reachability against the base, over land and over every way.
  for (const [kind, filter] of [
    ['cut-land', (w: WayType) => LAND.has(w)],
    ['cut-all', () => true],
  ] as const) {
    for (const id of cutOff(base, current, filter)) {
      const node = nodes.get(id)!;
      findings.push({ kind, text: node.place!.name, target: { kind: 'node', id }, at: node });
    }
  }
  return findings;
}

/**
 * What the dead end at junction `id` probably should have docked to: the nearest node or way of
 * the same kind (land, river, sea) within NEAR_MISS_PX, other than its own way and that way's far
 * end. A spot near a way's end means that end's node, as when drawing.
 */
function nearMiss(
  d: AtlasDataset,
  index: NetworkIndex,
  ways: Map<number, { way: WayType; from: number; to: number }>,
  id: number
): { to: { node: number } | { way: number; x: number; y: number }; distance: number } | null {
  const own = (d.connections[id] ?? [])[0];
  if (!own) return null;
  const kind = category(own.way);
  const at = nodePosition(d, id)!;
  const sameKind = (node: number) => (d.connections[node] ?? []).some((e) => category(e.way) === kind);
  // Places and unnamed places take any way; a junction only joins ways of its kind.
  const isPlace = (node: number) => d.places.some((p) => p.id === node);
  const candidates: Array<{ to: { node: number } | { way: number; x: number; y: number }; distance: number }> = [];
  const node = index.nodesNear(at, NEAR_MISS_PX).find((n) => n.id !== id && n.id !== own.to && (isPlace(n.id) || sameKind(n.id)));
  if (node) candidates.push({ to: { node: node.id }, distance: node.distance });
  const way = index.waysNear(at, NEAR_MISS_PX).find((w) => {
    const info = ways.get(w.polyline);
    return info && w.polyline !== own.polyline && info.from !== id && info.to !== id && category(info.way) === kind;
  });
  if (way) {
    const split = splitPoint(d, way.polyline, at);
    if (split && 'node' in split) {
      if (split.node !== own.to) candidates.push({ to: { node: split.node }, distance: way.distance });
    } else if (split) candidates.push({ to: { way: way.polyline, x: at.x, y: at.y }, distance: way.distance });
  }
  // A node beats a way at about the same distance: the way most likely runs into it.
  const score = (c: (typeof candidates)[number]) => c.distance - ('node' in c.to ? 1 : 0);
  return candidates.sort((a, b) => score(a) - score(b))[0] ?? null;
}

/** Land ways, rivers and sea routes; a road along a river is no doubling. */
function category(way: WayType): 'land' | 'river' | 'sea' {
  return LAND.has(way) ? 'land' : way === 'm' ? 'sea' : 'river';
}

/**
 * Pairs of ways of the same category that run within OVERLAP_PX of each other for at least
 * OVERLAP_MIN_PX, measured along one of them (each pair once). Segments sit in a grid, so
 * every sample point only looks at its neighbourhood.
 */
function overlaps(d: AtlasDataset, ways: Map<number, { way: WayType }>): Array<{ a: number; b: number; length: number }> {
  type Segment = { polyline: number; ax: number; ay: number; bx: number; by: number };
  const grid = new Map<string, Segment[]>();
  const cell = (x: number, y: number) => `${Math.floor(x / GRID_PX)},${Math.floor(y / GRID_PX)}`;
  for (const [id, flat] of Object.entries(d.polylines)) {
    const polyline = Number(id);
    for (let i = 0; i + 3 < flat.length; i += 2) {
      const seg = { polyline, ax: flat[i], ay: flat[i + 1], bx: flat[i + 2], by: flat[i + 3] };
      const x0 = Math.floor((Math.min(seg.ax, seg.bx) - OVERLAP_PX) / GRID_PX);
      const x1 = Math.floor((Math.max(seg.ax, seg.bx) + OVERLAP_PX) / GRID_PX);
      const y0 = Math.floor((Math.min(seg.ay, seg.by) - OVERLAP_PX) / GRID_PX);
      const y1 = Math.floor((Math.max(seg.ay, seg.by) + OVERLAP_PX) / GRID_PX);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) (grid.get(`${x},${y}`) ?? grid.set(`${x},${y}`, []).get(`${x},${y}`)!).push(seg);
    }
  }

  const covered = new Map<string, number>(); // "a-b" → length of a running beside b
  for (const [id, flat] of Object.entries(d.polylines)) {
    const polyline = Number(id);
    const kind = ways.get(polyline) && category(ways.get(polyline)!.way);
    if (!kind) continue;
    for (const p of samples(flat)) {
      const near = new Set<number>();
      for (const seg of grid.get(cell(p.x, p.y)) ?? []) {
        if (seg.polyline === polyline || near.has(seg.polyline)) continue;
        const other = ways.get(seg.polyline);
        if (!other || category(other.way) !== kind) continue;
        if (segmentDistance(p, seg) <= OVERLAP_PX) near.add(seg.polyline);
      }
      for (const other of near) covered.set(`${polyline}-${other}`, (covered.get(`${polyline}-${other}`) ?? 0) + SAMPLE_PX);
    }
  }

  const result: Array<{ a: number; b: number; length: number }> = [];
  for (const [key, length] of covered) {
    const [a, b] = key.split('-').map(Number);
    if (a > b && covered.has(`${b}-${a}`)) continue; // the pair is reported from its smaller id
    if (length >= OVERLAP_MIN_PX) result.push({ a, b, length });
  }
  return result;
}

/** Points every SAMPLE_PX along a course, leaving out OVERLAP_END_PX at both ends. */
function samples(flat: number[]): Point[] {
  const points: Point[] = [];
  let total = 0;
  for (let i = 2; i + 1 < flat.length; i += 2) total += Math.hypot(flat[i] - flat[i - 2], flat[i + 1] - flat[i - 1]);
  let walked = 0;
  let next = OVERLAP_END_PX;
  for (let i = 2; i + 1 < flat.length; i += 2) {
    const ax = flat[i - 2];
    const ay = flat[i - 1];
    const len = Math.hypot(flat[i] - ax, flat[i + 1] - ay);
    while (len && next <= walked + len && next <= total - OVERLAP_END_PX) {
      const t = (next - walked) / len;
      points.push({ x: ax + (flat[i] - ax) * t, y: ay + (flat[i + 1] - ay) * t });
      next += SAMPLE_PX;
    }
    walked += len;
  }
  return points;
}

function segmentDistance(p: Point, s: { ax: number; ay: number; bx: number; by: number }): number {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - s.ax) * dx + (p.y - s.ay) * dy) / len2)) : 0;
  return Math.hypot(p.x - (s.ax + t * dx), p.y - (s.ay + t * dy));
}

/**
 * Named places that shared a component with other places in the base but were split off it: for
 * each base component, the surviving members outside its largest current fragment.
 */
function cutOff(base: AtlasDataset, current: AtlasDataset, include: (way: WayType) => boolean): number[] {
  const before = components(base, include);
  const after = components(current, include);
  const named = new Set(current.places.filter((p) => p.searchable).map((p) => p.id));
  const groups = new Map<number, number[]>();
  for (const place of base.places) {
    if (!place.searchable || !named.has(place.id)) continue;
    const root = before.get(place.id);
    if (root === undefined) continue;
    (groups.get(root) ?? groups.set(root, []).get(root)!).push(place.id);
  }
  const result: number[] = [];
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const fragments = new Map<number, number[]>();
    for (const id of members) {
      const root = after.get(id) ?? -id; // no ways left: a fragment of its own
      (fragments.get(root) ?? fragments.set(root, []).get(root)!).push(id);
    }
    if (fragments.size < 2) continue;
    const largest = Math.max(...[...fragments.values()].map((f) => f.length));
    let skipped = false;
    for (const fragment of fragments.values()) {
      if (fragment.length === largest && !skipped) {
        skipped = true;
        continue;
      }
      result.push(...fragment);
    }
  }
  return result;
}

/** Union-find over the edges that pass `include`: node id → component root. Nodes without such an edge are absent. */
function components(d: AtlasDataset, include: (way: WayType) => boolean): Map<number, number> {
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(x, root);
    return root;
  };
  for (const [key, edges] of Object.entries(d.connections)) {
    const a = Number(key);
    for (const edge of edges) {
      if (!include(edge.way)) continue;
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(edge.to)) parent.set(edge.to, edge.to);
      parent.set(find(a), find(edge.to));
    }
  }
  const result = new Map<number, number>();
  for (const id of parent.keys()) result.set(id, find(id));
  return result;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
