import { TravelCategory, WayType } from '../models/atlas.models';

/**
 * Travel rules of the route planner. These are game-rule parameters (DSA5 travel speeds and the
 * way-quality multipliers the Magna Carta module uses), not map data — so they live in code while
 * everything geographic stays BYOD.
 */

/**
 * Map scale of the imported module's map: its Foundry scene grid is 50 px = 12 Meilen. Datasets of
 * other maps carry their own scale (`AtlasDataset.milesPerPixel`, see `AtlasGraph.milesPerPixel`).
 */
export const MILES_PER_PIXEL = 12 / 50;

export interface TravelMode {
  id: string;
  label: string;
  category: TravelCategory;
  /** Base speed in Meilen per hour. */
  speed: number;
  /** Regular travel hours per day. */
  dailyHours: number;
}

export const TRAVEL_MODES: readonly TravelMode[] = [
  { id: 'foot', label: 'Reisegruppe zu Fuß', category: 'road', speed: 3.75, dailyHours: 8 },
  { id: 'footLight', label: 'Wanderer mit leichtem Gepäck', category: 'road', speed: 5, dailyHours: 8 },
  { id: 'horse', label: 'Reisegruppe zu Pferd', category: 'road', speed: 5, dailyHours: 8 },
  { id: 'horseLight', label: 'Einzelreiter mit leichtem Gepäck', category: 'road', speed: 6.25, dailyHours: 8 },
  { id: 'caravan', label: 'Kamelkarawane', category: 'road', speed: 3.75, dailyHours: 8 },
  { id: 'cart', label: 'Karren', category: 'road', speed: 3.125, dailyHours: 8 },
  { id: 'wagon', label: 'Fuhrwerk', category: 'road', speed: 3.75, dailyHours: 8 },
  { id: 'coach', label: 'Kutsche', category: 'road', speed: 6.25, dailyHours: 8 },
  { id: 'sled', label: 'Schlitten', category: 'road', speed: 6.25, dailyHours: 8 },
  { id: 'riverBarge', label: 'Flusskahn', category: 'river', speed: 3.33, dailyHours: 12 },
  { id: 'riverSailer', label: 'Flusssegler', category: 'river', speed: 5, dailyHours: 12 },
  { id: 'riverGalley', label: 'Flussgaleere', category: 'river', speed: 6.25, dailyHours: 12 },
  { id: 'rowboat', label: 'Ruderboot', category: 'sea', speed: 3.125, dailyHours: 8 },
  { id: 'cog', label: 'Lastensegler (Potte)', category: 'sea', speed: 10, dailyHours: 12 },
  { id: 'fastSailer', label: 'Schnellsegler (Karavelle, Otta …)', category: 'sea', speed: 11.67, dailyHours: 12 },
  { id: 'galley', label: 'Galeere', category: 'sea', speed: 8.75, dailyHours: 8 },
  { id: 'galleyForced', label: 'Galeere, eilgerudert', category: 'sea', speed: 8.33, dailyHours: 12 },
  { id: 'dromon', label: 'Kurierdromone (Idealbedingungen)', category: 'sea', speed: 8.33, dailyHours: 24 },
];

export const TRAVEL_MODE_BY_ID: ReadonlyMap<string, TravelMode> = new Map(TRAVEL_MODES.map((m) => [m.id, m]));

/** Speed multiplier per way quality. Upstream river travel runs at half speed. */
export const WAY_MODIFIERS: Readonly<Record<WayType, number>> = { r: 1.1, l: 1, s: 0.8, f: 1, fr: 0.5, m: 1 };

export const WAY_LABELS: Readonly<Record<WayType, string>> = {
  r: 'Reichsstraße',
  l: 'Landstraße',
  s: 'Sonstiger Weg',
  f: 'Fluss (stromabwärts)',
  fr: 'Fluss (stromaufwärts)',
  m: 'Seeweg',
};

export const CATEGORY_LABELS: Readonly<Record<TravelCategory, string>> = {
  road: 'Landweg',
  river: 'Flussreise',
  sea: 'Seereise',
};

export function wayCategory(way: WayType): TravelCategory {
  if (way === 'm') return 'sea';
  if (way === 'f' || way === 'fr') return 'river';
  return 'road';
}
