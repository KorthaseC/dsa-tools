/**
 * Data model of the Aventurien atlas / route planner.
 *
 * Two sources fill it:
 * - `import`: the user's own copy of the "DSA 5 Atlas / Magna Carta" Foundry module (BYOD), kept
 *   in IndexedDB — nothing of it ships.
 * - `kartenpaket`: the Kramer map of the Ulisses "Kartenpaket" (fan licence) with a dataset derived
 *   from that map. The dataset ships under assets/atlas/kartenpaket/ (see its provenance fields), the
 *   map tiles come from a folder on our server (KARTENPAKET_TILES).
 *
 * Coordinates are pixels of the full-resolution map of the source (origin top-left, y pointing down).
 */

export type AtlasSource = 'import' | 'kartenpaket';

/** How an entry of the Kartenpaket dataset came about. Absent in imported data. */
export interface Provenance {
  /** "kartenpaket-kramer": position/course taken from the Kramer map. */
  source?: string;
  /** 0..1, how sure the automatic extraction is. */
  confidence?: number;
  /** `auto`: extracted automatically; `verified`: checked by hand. */
  status?: 'auto' | 'verified';
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Settlement category (the module's `sType`):
 * m Metropole, c Stadt, t Kleinstadt, s Dorf, v Siedlung/Weiler, l Burg/Ruine/sonstiger Ort, w Gewässer.
 */
export type PlaceType = 'm' | 'c' | 't' | 's' | 'v' | 'l' | 'w';

/**
 * Way type of a graph edge: r Reichsstraße, l Landstraße, s sonstiger Weg, m Meer.
 * Rivers are direction-dependent: `f` is the downstream direction, `fr` the upstream one of the
 * same polyline, so the two directions of one river edge carry different types.
 */
export type WayType = 'r' | 'l' | 's' | 'f' | 'fr' | 'm';

/** The three travel categories a way type belongs to; each one gets its own means of travel. */
export type TravelCategory = 'road' | 'river' | 'sea';

export interface AtlasPlace extends Point, Provenance {
  id: number;
  name: string;
  type: PlaceType;
  inhabitants?: number;
  /** Article title in Wiki Aventurica. */
  wiki?: string;
  /** False for the module's unnamed helper nodes ("Unbekannt_001") — routable, but never listed. */
  searchable: boolean;
  /** Kartenpaket only: whether the Kramer map writes a name next to the symbol. */
  labelled?: boolean;
}

/** A directed graph edge. Every edge exists in both directions (with `f`/`fr` swapped for rivers). */
export interface AtlasEdge extends Provenance {
  to: number;
  /** Id of the drawn polyline. It may run opposite to the travel direction. */
  polyline: number;
  /** Polyline length in map pixels. */
  length: number;
  way: WayType;
}

/** Runtime graph built from an {@link AtlasDataset}. */
export interface AtlasGraph {
  /** Position of every routable node: places AND the hidden junctions between them. */
  positions: Map<number, Point>;
  adjacency: Map<number, AtlasEdge[]>;
  polylines: Map<number, Point[]>;
  /** Map scale of the source map. */
  milesPerPixel: number;
}

/** A historical state of the political map (Gegenwart, 994 BF, …). */
export interface AtlasEra {
  key: string;
  label: string;
  year: number;
  isDefault: boolean;
}

/**
 * Kind of an area layer. The era-dependent ones (political … baronie) exist once per era; the
 * landscape ones (region, subregion, sea) are timeless.
 */
export type AreaKind = 'political' | 'provinz' | 'grafschaft' | 'baronie' | 'region' | 'subregion' | 'sea';

export interface AtlasArea {
  key: string;
  label: string;
  /** Polygons → rings (outer first, then holes) → flat [x0, y0, x1, y1, …] in map pixels. */
  polygons: number[][][];
}

export interface AreaLayer {
  id: string;
  kind: AreaKind;
  /** Era key for political layers; null for timeless landscape layers. */
  era: string | null;
  areas: AtlasArea[];
}

export type TileLayerId = 'base' | 'terrainNames' | 'waterNames';

/**
 * A tile pyramid stored in IndexedDB. Zoom 0 is native resolution (1 tile pixel = 1 map pixel);
 * every lower zoom halves it, down to `minZoom`, where the whole map fits a single tile.
 */
export interface TileLayerInfo {
  id: TileLayerId;
  tileSize: number;
  minZoom: number;
  /** WebP for the opaque base map and the transparent label overlays alike. */
  mimeType: string;
}

/** What the planner knows about the stored import without loading the heavy parts. */
export interface AtlasMeta {
  formatVersion: 1;
  sourceVersion: string;
  importedAt: string;
  map: { width: number; height: number };
  tileLayers: TileLayerInfo[];
  placeCount: number;
}

/**
 * The normalized, storage-friendly dataset kept in IndexedDB and inside the Lite-ZIP.
 * Records instead of Maps so it survives structured clone and JSON alike.
 */
export interface AtlasDataset {
  formatVersion: 1;
  /** Kartenpaket only: how often the dataset editor exported it (absent = never). */
  revision?: number;
  /** Version of the source module the data was imported from (e.g. "8.1.1"). */
  sourceVersion: string;
  map: { width: number; height: number };
  places: AtlasPlace[];
  /** Unnamed routing junctions (river mouths, crossroads). */
  junctions: Array<Point & Provenance & { id: number }>;
  connections: Record<string, AtlasEdge[]>;
  /** Polyline id → flat coordinate list [x0, y0, x1, y1, …] (half the size of point objects). */
  polylines: Record<string, number[]>;
  eras: AtlasEra[];
  areaLayers: AreaLayer[];
  /** Map scale; absent = the module map's 12 Meilen per 50 px. */
  milesPerPixel?: number;
  /** Kartenpaket only: link to the licence, which must stay visible while the map is shown. */
  license?: { url: string };
}
