import { AreaKind, PlaceType, WayType } from '../models/atlas.models';

/**
 * Map zoom: 0 is native resolution, the whole of Aventurien fits a screen at about -4. Small places
 * appear only when zoomed in, so the overview is not a carpet of dots.
 */
export interface PlaceStyle {
  label: string;
  radius: number;
  fill: string;
  /** Zoom from which the marker is drawn. */
  markerZoom: number;
  /** Zoom from which its name is written next to it. */
  labelZoom: number;
}

export const PLACE_STYLES: Readonly<Record<PlaceType, PlaceStyle>> = {
  m: { label: 'Metropole', radius: 6, fill: '#f5e8c8', markerZoom: -Infinity, labelZoom: -4.5 },
  c: { label: 'Stadt', radius: 5, fill: '#f5e8c8', markerZoom: -3.75, labelZoom: -3 },
  t: { label: 'Kleinstadt', radius: 4, fill: '#f5e8c8', markerZoom: -2.75, labelZoom: -2 },
  s: { label: 'Dorf', radius: 3.5, fill: '#e8dcc0', markerZoom: -2.25, labelZoom: -1.25 },
  v: { label: 'Siedlung', radius: 3, fill: '#e8dcc0', markerZoom: -1.75, labelZoom: -0.75 },
  l: { label: 'Burg, Ruine, Ort', radius: 3, fill: '#8a6a3e', markerZoom: -1.75, labelZoom: -0.75 },
  // Rivers are routing nodes; their names are already printed by the water-names overlay.
  w: { label: 'Gewässer', radius: 3, fill: '#2f6fb0', markerZoom: Infinity, labelZoom: Infinity },
};

export const MARKER_STROKE = '#3a2810';
export const SELECTED_STROKE = '#b3261e';

export interface LineStyle {
  color: string;
  weight: number;
  dashArray?: string;
}

export const WAY_STYLES: Readonly<Record<WayType, LineStyle>> = {
  r: { color: '#b3261e', weight: 3 },
  l: { color: '#d07a12', weight: 2.5 },
  s: { color: '#6a5030', weight: 2, dashArray: '6 4' },
  f: { color: '#1f6fbf', weight: 2.5 },
  fr: { color: '#1f6fbf', weight: 2.5 },
  m: { color: '#174a7c', weight: 2, dashArray: '2 6' },
};

/**
 * The planned route is drawn brighter than the way network: the painted map already uses dark
 * blues for water, so a sea route in the network's colour vanishes. Also the legend of the stages.
 */
export const ROUTE_STYLES: Readonly<Record<WayType, LineStyle>> = {
  r: { color: '#e53935', weight: 3 },
  l: { color: '#fb8c00', weight: 3 },
  s: { color: '#c9a227', weight: 3, dashArray: '8 5' },
  f: { color: '#29b6f6', weight: 3 },
  fr: { color: '#29b6f6', weight: 3 },
  m: { color: '#7fe0f0', weight: 3, dashArray: '10 6' },
};

export const AREA_COLORS: Readonly<Record<AreaKind, string>> = {
  political: '#7a1f1f',
  provinz: '#b36b00',
  grafschaft: '#5a3a8a',
  baronie: '#2e6b2e',
  region: '#8a5a1e',
  subregion: '#1e6b6b',
  sea: '#174a7c',
};
