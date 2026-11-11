import { AtlasGraph, TravelCategory, WayType } from '../models/atlas.models';
import { findShortestPath, PathStep } from './pathfinder';
import { TRAVEL_MODE_BY_ID, TravelMode, WAY_MODIFIERS, wayCategory } from './travel-modes.const';

export interface CategorySettings {
  enabled: boolean;
  modeId: string;
  /** Travel hours per day; falls back to the mode's regular value. */
  dailyHours?: number;
}

export type TravelSettings = Record<TravelCategory, CategorySettings>;

export const DEFAULT_TRAVEL_SETTINGS: TravelSettings = {
  road: { enabled: true, modeId: 'foot' },
  river: { enabled: false, modeId: 'riverBarge' },
  sea: { enabled: false, modeId: 'cog' },
};

/** A run of consecutive edges of the same way type, travelled with one means of travel. */
export interface RouteStage {
  way: WayType;
  category: TravelCategory;
  mode: TravelMode;
  from: number;
  to: number;
  /** Every node the stage passes, both ends included. */
  nodes: number[];
  steps: PathStep[];
  miles: number;
  hours: number;
  /** Fraction of travel days, measured in the daily hours of this stage's means of travel. */
  days: number;
}

/** The way between two consecutive waypoints. */
export interface RouteLeg {
  from: number;
  to: number;
  stages: RouteStage[];
  miles: number;
  hours: number;
  days: number;
}

export interface PlannedRoute {
  legs: RouteLeg[];
  miles: number;
  hours: number;
  days: number;
}

export type RoutePlanResult =
  | { ok: true; route: PlannedRoute }
  /** `failedLeg` is the index of the first waypoint pair without a connection. */
  | { ok: false; failedLeg: number };

/**
 * Plans the fastest route through all waypoints in order. Each leg is optimised on travel time,
 * not distance: a longer Reichsstraße can beat a short Pfad, and a ship beats walking along a coast.
 */
export function planRoute(graph: AtlasGraph, waypoints: number[], settings: TravelSettings): RoutePlanResult {
  const modes = resolveModes(settings);
  const speedOf = (way: WayType): number => {
    const mode = modes[wayCategory(way)];
    return mode ? mode.speed * WAY_MODIFIERS[way] : 0;
  };
  const cost = (edge: { length: number; way: WayType }): number => {
    const speed = speedOf(edge.way);
    return speed > 0 ? (edge.length * graph.milesPerPixel) / speed : Infinity;
  };
  const fastest = Math.max(0, ...(Object.keys(WAY_MODIFIERS) as WayType[]).map(speedOf));
  const heuristicPerPixel = fastest > 0 ? graph.milesPerPixel / fastest : 0;

  const legs: RouteLeg[] = [];
  for (let i = 0; i + 1 < waypoints.length; i++) {
    const steps = findShortestPath(graph, waypoints[i], waypoints[i + 1], cost, heuristicPerPixel);
    if (!steps) return { ok: false, failedLeg: i };
    const stages = buildStages(steps, modes, settings, graph.milesPerPixel);
    legs.push({ from: waypoints[i], to: waypoints[i + 1], stages, ...sum(stages) });
  }
  return { ok: true, route: { legs, ...sum(legs) } };
}

/** Daily travel hours for a category: the user's override, else the mode's regular value. */
export function dailyHoursFor(settings: TravelSettings, category: TravelCategory): number {
  const override = settings[category].dailyHours;
  if (override && override > 0) return override;
  return TRAVEL_MODE_BY_ID.get(settings[category].modeId)?.dailyHours ?? 8;
}

function resolveModes(settings: TravelSettings): Record<TravelCategory, TravelMode | null> {
  const resolve = (category: TravelCategory): TravelMode | null => {
    const { enabled, modeId } = settings[category];
    const mode = TRAVEL_MODE_BY_ID.get(modeId);
    return enabled && mode?.category === category ? mode : null;
  };
  return { road: resolve('road'), river: resolve('river'), sea: resolve('sea') };
}

function buildStages(
  steps: PathStep[],
  modes: Record<TravelCategory, TravelMode | null>,
  settings: TravelSettings,
  milesPerPixel: number
): RouteStage[] {
  const stages: RouteStage[] = [];
  for (const step of steps) {
    const { way } = step.edge;
    let stage = stages[stages.length - 1];
    if (!stage || stage.way !== way) {
      const category = wayCategory(way);
      stage = { way, category, mode: modes[category]!, from: step.from, to: step.from, nodes: [step.from], steps: [], miles: 0, hours: 0, days: 0 };
      stages.push(stage);
    }
    const miles = step.edge.length * milesPerPixel;
    const hours = miles / (stage.mode.speed * WAY_MODIFIERS[way]);
    stage.steps.push(step);
    stage.nodes.push(step.edge.to);
    stage.to = step.edge.to;
    stage.miles += miles;
    stage.hours += hours;
    stage.days += hours / dailyHoursFor(settings, stage.category);
  }
  return stages;
}

function sum(parts: Array<{ miles: number; hours: number; days: number }>): { miles: number; hours: number; days: number } {
  return parts.reduce((acc, p) => ({ miles: acc.miles + p.miles, hours: acc.hours + p.hours, days: acc.days + p.days }), {
    miles: 0,
    hours: 0,
    days: 0,
  });
}
