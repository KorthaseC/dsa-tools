import { AtlasEdge, AtlasGraph } from '../models/atlas.models';

/** Cost of travelling one edge; `Infinity` makes it impassable. */
export type EdgeCost = (edge: AtlasEdge) => number;

export interface PathStep {
  from: number;
  edge: AtlasEdge;
}

/**
 * A* over the atlas graph. `heuristicPerPixel` converts the straight-line pixel distance into a
 * lower bound of the remaining cost — it must not exceed the cheapest cost per pixel of any edge,
 * otherwise the result is no longer guaranteed to be optimal. 0 degrades to Dijkstra.
 * Returns the edges from start to goal (empty when start = goal), or null if the goal is unreachable.
 */
export function findShortestPath(
  graph: AtlasGraph,
  start: number,
  goal: number,
  cost: EdgeCost,
  heuristicPerPixel = 0
): PathStep[] | null {
  if (!graph.positions.has(start) || !graph.positions.has(goal)) return null;
  if (start === goal) return [];

  const goalPos = graph.positions.get(goal)!;
  const heuristic = (id: number): number => {
    const p = graph.positions.get(id);
    return p ? Math.hypot(p.x - goalPos.x, p.y - goalPos.y) * heuristicPerPixel : 0;
  };

  const best = new Map<number, number>([[start, 0]]);
  const cameFrom = new Map<number, PathStep>();
  const closed = new Set<number>();
  const open = new MinHeap();
  open.push(start, heuristic(start));

  while (open.size > 0) {
    const current = open.pop();
    if (current === goal) break;
    if (closed.has(current)) continue; // stale heap entry (lazy deletion)
    closed.add(current);

    const currentCost = best.get(current)!;
    for (const edge of graph.adjacency.get(current) ?? []) {
      const edgeCost = cost(edge);
      if (!Number.isFinite(edgeCost) || edgeCost < 0) continue;
      const candidate = currentCost + edgeCost;
      if (candidate < (best.get(edge.to) ?? Infinity)) {
        best.set(edge.to, candidate);
        cameFrom.set(edge.to, { from: current, edge });
        open.push(edge.to, candidate + heuristic(edge.to));
      }
    }
  }

  if (!best.has(goal)) return null;

  const steps: PathStep[] = [];
  for (let node = goal; node !== start; ) {
    const step = cameFrom.get(node)!;
    steps.push(step);
    node = step.from;
  }
  return steps.reverse();
}

/** Binary min-heap of node ids keyed by priority. */
class MinHeap {
  private readonly ids: number[] = [];
  private readonly keys: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, key: number): void {
    this.ids.push(id);
    this.keys.push(key);
    let i = this.ids.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= this.keys[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): number {
    const top = this.ids[0];
    const lastId = this.ids.pop()!;
    const lastKey = this.keys.pop()!;
    if (this.ids.length > 0) {
      this.ids[0] = lastId;
      this.keys[0] = lastKey;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.keys.length && this.keys[left] < this.keys[smallest]) smallest = left;
        if (right < this.keys.length && this.keys[right] < this.keys[smallest]) smallest = right;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.ids[a], this.ids[b]] = [this.ids[b], this.ids[a]];
    [this.keys[a], this.keys[b]] = [this.keys[b], this.keys[a]];
  }
}
