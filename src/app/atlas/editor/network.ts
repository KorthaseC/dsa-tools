import type { AtlasDataset, AtlasPlace, Point, WayType } from '../models/atlas.models';

/**
 * A routing node as the editor shows it. Unnamed places are Kramer dots without a name: they exist
 * only to carry ways and are never listed in the planner.
 */
export interface EditorNode extends Point {
  id: number;
  kind: 'place' | 'unnamed' | 'junction';
  place: AtlasPlace | null;
}

/** One drawn way. Rivers run `from` → `to` downstream; other ways have no direction. */
export interface EditorWay {
  polyline: number;
  way: WayType;
  from: number;
  to: number;
  /** Length in map pixels. */
  length: number;
  status?: 'auto' | 'verified';
  confidence?: number;
}

export interface NetworkStats {
  places: number;
  unnamed: number;
  junctions: number;
  /** Drawn ways per type; a river counts once (as `f`), not per direction. */
  ways: Partial<Record<WayType, number>>;
  verifiedPlaces: number;
}

export function indexNodes(dataset: AtlasDataset): Map<number, EditorNode> {
  const nodes = new Map<number, EditorNode>();
  for (const place of dataset.places) {
    nodes.set(place.id, { id: place.id, x: place.x, y: place.y, kind: place.searchable ? 'place' : 'unnamed', place });
  }
  for (const junction of dataset.junctions) {
    nodes.set(junction.id, { id: junction.id, x: junction.x, y: junction.y, kind: 'junction', place: null });
  }
  return nodes;
}

/** Every drawn way once, keyed by polyline id. */
export function indexWays(dataset: AtlasDataset): Map<number, EditorWay> {
  const ways = new Map<number, EditorWay>();
  for (const [key, edges] of Object.entries(dataset.connections)) {
    for (const edge of edges) {
      // A river is stored in both directions; keep the downstream one.
      if (ways.has(edge.polyline) && edge.way !== 'f') continue;
      ways.set(edge.polyline, {
        polyline: edge.polyline,
        way: edge.way,
        from: Number(key),
        to: edge.to,
        length: edge.length,
        status: edge.status,
        confidence: edge.confidence,
      });
    }
  }
  return ways;
}

export function networkStats(dataset: AtlasDataset, ways: Map<number, EditorWay>): NetworkStats {
  const byType: Partial<Record<WayType, number>> = {};
  for (const way of ways.values()) byType[way.way] = (byType[way.way] ?? 0) + 1;
  return {
    places: dataset.places.filter((p) => p.searchable).length,
    unnamed: dataset.places.filter((p) => !p.searchable).length,
    junctions: dataset.junctions.length,
    ways: byType,
    verifiedPlaces: dataset.places.filter((p) => p.status === 'verified').length,
  };
}
