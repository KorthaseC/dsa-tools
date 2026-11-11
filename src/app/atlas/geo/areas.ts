import { AreaKind, AtlasDataset, Point } from '../models/atlas.models';

export interface AreaHit {
  kind: AreaKind;
  label: string;
}

/** The political kinds: they exist once per era. Regions and seas are timeless. */
export const ERA_AREA_KINDS: ReadonlySet<AreaKind> = new Set<AreaKind>(['political', 'provinz', 'grafschaft', 'baronie']);

/** Display order from the largest political unit down, then the landscapes. */
export const AREA_KIND_ORDER: readonly AreaKind[] = ['political', 'provinz', 'grafschaft', 'baronie', 'region', 'subregion', 'sea'];

export const AREA_KIND_LABELS: Readonly<Record<AreaKind, string>> = {
  political: 'Reich',
  provinz: 'Provinz',
  grafschaft: 'Grafschaft',
  baronie: 'Baronie',
  region: 'Großregion',
  subregion: 'Region',
  sea: 'Meer',
};

/** Every area of the given era (plus the timeless landscapes) that contains the point. */
export function areasAt(dataset: AtlasDataset, point: Point, era: string): AreaHit[] {
  const hits: AreaHit[] = [];
  for (const layer of dataset.areaLayers) {
    if (layer.era !== null && layer.era !== era) continue;
    for (const area of layer.areas) {
      if (area.polygons.some((polygon) => polygonContains(polygon, point))) hits.push({ kind: layer.kind, label: area.label });
    }
  }
  return hits.sort((a, b) => AREA_KIND_ORDER.indexOf(a.kind) - AREA_KIND_ORDER.indexOf(b.kind));
}

/** Inside the outer ring and outside every hole. */
export function polygonContains(rings: number[][], { x, y }: Point): boolean {
  if (!rings.length || !ringContains(rings[0], x, y)) return false;
  return !rings.slice(1).some((hole) => ringContains(hole, x, y));
}

/** Even-odd ray casting over a flat [x0, y0, x1, y1, …] ring. */
function ringContains(ring: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i];
    const yi = ring[i + 1];
    const xj = ring[j];
    const yj = ring[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
