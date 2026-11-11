import { gunzipSync } from 'fflate';
import {
  AreaKind,
  AreaLayer,
  AtlasArea,
  AtlasDataset,
  AtlasEdge,
  AtlasEra,
  AtlasPlace,
  PlaceType,
  WayType,
} from '../models/atlas.models';
import { ERA_AREA_KINDS } from '../geo/areas';
import { AreaLayerCorrection, correctionFor, transformRing } from './area-corrections';
import { relativeModulePath, SourceFiles } from './source-files';

/** One image of the map, placed at its pixel offset in the full map. */
export interface MapImage {
  blob: Blob;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ParsedModule {
  dataset: AtlasDataset;
  /** The base map, split into several images by the module. */
  mapParts: MapImage[];
  /** Transparent full-size label overlays; absent ones are simply not offered. */
  overlays: { terrainNames?: MapImage; waterNames?: MapImage };
}

export class AtlasImportError extends Error {}

const PLACE_TYPES = new Set<PlaceType>(['m', 'c', 't', 's', 'v', 'l', 'w']);
const WAY_TYPES = new Set<WayType>(['r', 'l', 's', 'f', 'fr', 'm']);
const MAP_PART = /^icons\/maps\/aventurien_steffenbrand_part_(\d+)\.webp$/;

// Raw shapes of the module files — only the fields the planner reads.
interface RawNode {
  id: number;
  x: number;
  y: number;
  sType?: string;
  inhabitants?: number | string;
  wiki?: string;
  excludeFromSearch?: boolean;
}
interface RawEdge {
  t: number;
  p: number;
  d: number;
  s: string;
}
interface RawEdges {
  connections: Record<string, RawEdge[]>;
  edges: Record<string, Array<[number, number, number]>>;
}
interface RawMapArea {
  src?: string;
  filter?: string;
  areas?: Record<string, { dm: number }>;
}
interface RawEra {
  key: string;
  name: string;
  year: number;
  default?: boolean;
  regions: string;
}
interface RawFeatureCollection {
  features: Array<{ properties: { DN: number }; geometry: { type: string; coordinates: unknown } }>;
}
type Lang = Record<string, unknown>;

/** Turns the files of the Foundry module "DSA 5 Atlas / Magna Carta" into the planner's dataset. */
export async function parseModule(files: SourceFiles): Promise<ParsedModule> {
  const manifest = await readJson<{ id?: string; version?: string }>(files, 'module.json', false);
  if (manifest?.id && manifest.id !== 'dsa5-atlas') {
    throw new AtlasImportError(`Das ist das Modul „${manifest.id}“, nicht „dsa5-atlas“.`);
  }

  const nodes = await readJson<Record<string, RawNode>>(files, 'modules/data/nodes.json');
  const crossings = (await readJson<Record<string, RawNode>>(files, 'modules/data/crossings.json', false)) ?? {};
  const edges = await readJson<RawEdges>(files, 'modules/data/edges.json');
  const lang = (await readJson<Lang>(files, 'lang/de.json', false)) ?? {};

  const mapParts = await layoutMapParts(files);
  const width = Math.max(...mapParts.map((p) => p.x + p.width));
  const height = Math.max(...mapParts.map((p) => p.y + p.height));

  const places = parsePlaces(nodes);
  const junctions = Object.values(crossings)
    .filter((c) => Number.isFinite(c.id) && Number.isFinite(c.x) && Number.isFinite(c.y))
    .map((c) => ({ id: c.id, x: c.x, y: c.y }));
  const { connections, polylines } = parseEdges(edges);
  const { eras, areaLayers } = await parseAreas(files, lang);

  const overlays: ParsedModule['overlays'] = {};
  for (const [id, file] of [
    ['terrainNames', 'gelaendenamen'],
    ['waterNames', 'wassernamen'],
  ] as const) {
    const blob = files.get(`icons/maps/${file}.webp`);
    const size = blob && (await webpSize(blob));
    // Overlays are drawn over the whole map; one with other proportions would be misplaced.
    if (blob && size && size.width === width && size.height === height) overlays[id] = { blob, x: 0, y: 0, ...size };
  }

  return {
    dataset: {
      formatVersion: 1,
      sourceVersion: manifest?.version ?? 'unbekannt',
      map: { width, height },
      places,
      junctions,
      connections,
      polylines,
      eras,
      areaLayers,
    },
    mapParts,
    overlays,
  };
}

function parsePlaces(nodes: Record<string, RawNode>): AtlasPlace[] {
  const places: AtlasPlace[] = [];
  for (const [name, node] of Object.entries(nodes)) {
    if (!Number.isFinite(node.id) || !Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    const type = PLACE_TYPES.has(node.sType as PlaceType) ? (node.sType as PlaceType) : 'v';
    // The module's schema stores inhabitants as a string field; values like "1.600" occur.
    const inhabitants = parseInt(String(node.inhabitants ?? '').replace(/\D/g, ''), 10);
    places.push({
      id: node.id,
      name,
      x: node.x,
      y: node.y,
      type,
      ...(inhabitants > 0 && type !== 'w' ? { inhabitants } : {}),
      ...(node.wiki ? { wiki: node.wiki } : {}),
      searchable: !node.excludeFromSearch,
    });
  }
  return places;
}

function parseEdges(raw: RawEdges): Pick<AtlasDataset, 'connections' | 'polylines'> {
  if (!raw?.connections || !raw.edges) throw new AtlasImportError('edges.json hat ein unbekanntes Format.');
  const connections: Record<string, AtlasEdge[]> = {};
  const used = new Set<number>();
  for (const [from, list] of Object.entries(raw.connections)) {
    const edges = (list ?? [])
      .filter((e) => Number.isFinite(e.t) && Number.isFinite(e.d) && WAY_TYPES.has(e.s as WayType))
      .map((e) => ({ to: e.t, polyline: e.p, length: e.d, way: e.s as WayType }));
    if (edges.length) connections[from] = edges;
    edges.forEach((e) => used.add(e.polyline));
  }

  const polylines: Record<string, number[]> = {};
  for (const id of used) {
    const points = raw.edges[id];
    if (Array.isArray(points)) polylines[id] = points.flatMap(([x, y]) => [round1(x), round1(y)]);
  }
  return { connections, polylines };
}

/** Political layers per era (eras/*.json) plus the timeless landscape layers (regions.json). */
async function parseAreas(files: SourceFiles, lang: Lang): Promise<Pick<AtlasDataset, 'eras' | 'areaLayers'>> {
  const eras: AtlasEra[] = [];
  const areaLayers: AreaLayer[] = [];

  const erasFile = await readJson<{ eras: Record<string, RawEra> }>(files, 'modules/data/eras.json', false);
  for (const era of Object.values(erasFile?.eras ?? {})) {
    const rel = relativeModulePath(era.regions ?? '');
    const definition = rel ? await readJson<{ mapareas: Record<string, RawMapArea> }>(files, rel, false) : null;
    if (!definition) continue;
    // The module labels past eras "994BF"; the site writes "994 BF".
    const label = (translate(lang, era.name) ?? `${era.year} BF`).replace(/(\d)BF\b/, '$1 BF');
    eras.push({ key: era.key, label, year: era.year, isDefault: !!era.default });
    for (const [layerKey, area] of Object.entries(definition.mapareas ?? {})) {
      const kind = area.filter as AreaKind;
      if (!ERA_AREA_KINDS.has(kind)) continue;
      const layer = await parseAreaLayer(files, lang, layerKey, area, kind, era.key);
      if (layer) areaLayers.push(layer);
    }
  }

  const regions = await readJson<{ mapareas: Record<string, RawMapArea> }>(files, 'modules/data/regions.json', false);
  for (const [layerKey, area] of Object.entries(regions?.mapareas ?? {})) {
    const kind: AreaKind | null =
      layerKey === 'regions' ? 'region' : layerKey === 'meere' ? 'sea' : area.filter === 'subregion' ? 'subregion' : null;
    if (!kind) continue; // herbarium, biomes, climate: not shown by the planner
    const layer = await parseAreaLayer(files, lang, layerKey, area, kind, null);
    if (layer) areaLayers.push(layer);
  }

  eras.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.year - a.year);
  return { eras, areaLayers };
}

async function parseAreaLayer(
  files: SourceFiles,
  lang: Lang,
  layerKey: string,
  definition: RawMapArea,
  kind: AreaKind,
  era: string | null
): Promise<AreaLayer | null> {
  const rel = relativeModulePath(definition.src ?? '');
  const blob = rel ? files.get(rel) : undefined;
  if (!blob || !definition.areas) return null;

  const geo = JSON.parse(new TextDecoder().decode(gunzipSync(new Uint8Array(await blob.arrayBuffer())))) as RawFeatureCollection;
  const keyByDn = new Map(Object.entries(definition.areas).map(([key, a]) => [a.dm, key]));
  const areas = new Map<string, AtlasArea>();
  const correction = correctionFor(rel.slice(rel.lastIndexOf('/') + 1), countVertices(geo));

  for (const feature of geo.features ?? []) {
    const key = keyByDn.get(feature.properties?.DN);
    if (!key) continue;
    const polygons = toPolygons(feature.geometry, correction);
    if (!polygons.length) continue;
    const area = areas.get(key) ?? { key, label: translate(lang, `DSA5.REGIONS.${layerKey}.${key}`) ?? prettifyKey(key), polygons: [] };
    area.polygons.push(...polygons);
    areas.set(key, area);
  }
  return areas.size ? { id: `${era ?? 'landscape'}:${layerKey}`, kind, era, areas: [...areas.values()] } : null;
}

/**
 * GeoJSON stores the map with y pointing up (negated); the planner uses image pixels. A known
 * misalignment of the layer ({@link correctionFor}) is fixed on the way.
 */
function toPolygons(geometry: { type: string; coordinates: unknown }, correction: AreaLayerCorrection['affine'] | null): number[][][] {
  const ring = (coords: number[][]): number[] => {
    // `0 - y`, not `-y`: negating 0 yields -0, which would end up in the stored data.
    const flat = coords.flatMap(([x, y]) => [x, 0 - y]);
    return (correction ? transformRing(flat, correction) : flat).map(round1);
  };
  if (geometry?.type === 'Polygon') return [(geometry.coordinates as number[][][]).map(ring)];
  if (geometry?.type === 'MultiPolygon') return (geometry.coordinates as number[][][][]).map((p) => p.map(ring));
  return [];
}

/** All coordinates of all features — the fingerprint a correction is guarded by. */
function countVertices(geo: RawFeatureCollection): number {
  const count = (c: unknown): number => (Array.isArray(c) ? (typeof c[0] === 'number' ? 1 : c.reduce((sum: number, x) => sum + count(x), 0)) : 0);
  return (geo.features ?? []).reduce((sum, f) => sum + count(f.geometry?.coordinates), 0);
}

/**
 * Places the map part images. The module splits the map into a grid (four parts for a texture-size
 * limit of 8192 px); the grid shape follows from the image sizes — the one column count for which
 * all parts of a column share a width and all parts of a row share a height.
 */
async function layoutMapParts(files: SourceFiles): Promise<MapImage[]> {
  const parts: Array<{ index: number; blob: Blob; width: number; height: number }> = [];
  for (const [rel, blob] of files) {
    const match = MAP_PART.exec(rel);
    if (!match) continue;
    const size = await webpSize(blob);
    if (!size) throw new AtlasImportError(`Kartenbild ${rel} ist kein lesbares WebP.`);
    parts.push({ index: Number(match[1]), blob, ...size });
  }
  if (!parts.length) {
    throw new AtlasImportError('Die Kartenbilder (icons/maps/aventurien_steffenbrand_part_*.webp) fehlen.');
  }
  parts.sort((a, b) => a.index - b.index);

  for (let cols = 1; cols <= parts.length; cols++) {
    if (parts.length % cols) continue;
    const at = (row: number, col: number) => parts[row * cols + col];
    const consistent = parts.every(
      (p, i) => p.width === at(0, i % cols).width && p.height === at(Math.floor(i / cols), 0).height
    );
    if (!consistent) continue;
    const xOffset = (col: number) => Array.from({ length: col }, (_, c) => at(0, c).width).reduce((a, b) => a + b, 0);
    const yOffset = (row: number) => Array.from({ length: row }, (_, r) => at(r, 0).height).reduce((a, b) => a + b, 0);
    return parts.map((p, i) => ({ blob: p.blob, width: p.width, height: p.height, x: xOffset(i % cols), y: yOffset(Math.floor(i / cols)) }));
  }
  throw new AtlasImportError('Die Kartenteile lassen sich zu keinem Raster zusammensetzen.');
}

/** Reads width and height from a WebP header (VP8, VP8L or VP8X) without decoding the image. */
export async function webpSize(blob: Blob): Promise<{ width: number; height: number } | null> {
  const b = new DataView(await blob.slice(0, 40).arrayBuffer());
  if (b.byteLength < 30) return null;
  const tag = (o: number) => String.fromCharCode(b.getUint8(o), b.getUint8(o + 1), b.getUint8(o + 2), b.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP') return null;
  const uint24 = (o: number) => b.getUint8(o) | (b.getUint8(o + 1) << 8) | (b.getUint8(o + 2) << 16);
  switch (tag(12)) {
    case 'VP8X':
      return { width: uint24(24) + 1, height: uint24(27) + 1 };
    case 'VP8L': {
      const bits = b.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    case 'VP8 ':
      return { width: b.getUint16(26, true) & 0x3fff, height: b.getUint16(28, true) & 0x3fff };
    default:
      return null;
  }
}

async function readJson<T>(files: SourceFiles, rel: string, required = true): Promise<T | null> {
  const blob = files.get(rel);
  if (!blob) {
    if (required) throw new AtlasImportError(`Die Datei ${rel} fehlt.`);
    return null;
  }
  try {
    return JSON.parse(await blob.text()) as T;
  } catch {
    throw new AtlasImportError(`Die Datei ${rel} ist kein gültiges JSON.`);
  }
}

/** Looks up a dotted key ("DSA5.REGIONS.political.thorwal") in the module's language file. */
function translate(lang: Lang, key: string): string | null {
  let node: unknown = lang;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object') return null;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : null;
}

function prettifyKey(key: string): string {
  return key
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
