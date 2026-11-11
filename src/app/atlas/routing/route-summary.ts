import { AtlasPlace, TravelCategory, WayType } from '../models/atlas.models';
import { PlannedRoute } from './route-planner';
import { WAY_LABELS } from './travel-modes.const';

export interface StageSummary {
  way: WayType;
  wayLabel: string;
  category: TravelCategory;
  modeLabel: string;
  fromName: string;
  toName: string;
  /** Named places passed between the two ends. */
  via: string[];
  miles: number;
  hours: number;
  days: number;
}

export interface LegSummary {
  fromName: string;
  toName: string;
  stages: StageSummary[];
  miles: number;
  hours: number;
  days: number;
}

/**
 * Names the stages of a route for display. A stage may begin or end at an unnamed junction; it is
 * then named after the nearest place before (or after) it on the way.
 */
export function summarizeRoute(route: PlannedRoute, places: ReadonlyMap<number, AtlasPlace>): LegSummary[] {
  const nameOf = (id: number): string | null => {
    const place = places.get(id);
    return place && place.searchable && place.type !== 'w' ? place.name : null;
  };

  return route.legs.map((leg) => {
    const nodes = [leg.from, ...leg.stages.flatMap((s) => s.nodes.slice(1))];
    const nameBefore = (index: number) => {
      for (let i = index; i >= 0; i--) if (nameOf(nodes[i])) return nameOf(nodes[i])!;
      return '–';
    };
    const nameAfter = (index: number) => {
      for (let i = index; i < nodes.length; i++) if (nameOf(nodes[i])) return nameOf(nodes[i])!;
      return '–';
    };

    let offset = 0;
    const stages = leg.stages.map((stage) => {
      const first = offset;
      const last = offset + stage.nodes.length - 1;
      offset = last;
      return {
        way: stage.way,
        wayLabel: WAY_LABELS[stage.way],
        category: stage.category,
        modeLabel: stage.mode.label,
        fromName: nameBefore(first),
        toName: nameAfter(last),
        via: stage.nodes.slice(1, -1).map(nameOf).filter((n): n is string => !!n),
        miles: stage.miles,
        hours: stage.hours,
        days: stage.days,
      };
    });

    return { fromName: nameOf(leg.from) ?? '–', toName: nameOf(leg.to) ?? '–', stages, miles: leg.miles, hours: leg.hours, days: leg.days };
  });
}

/** Totals per travel category, e.g. "120 Meilen zu Fuß, 300 Meilen per Schiff". */
export function totalsByCategory(route: PlannedRoute): Array<{ category: TravelCategory; modeLabel: string; miles: number; hours: number; days: number }> {
  const totals = new Map<TravelCategory, { category: TravelCategory; modeLabel: string; miles: number; hours: number; days: number }>();
  for (const stage of route.legs.flatMap((l) => l.stages)) {
    const t = totals.get(stage.category) ?? { category: stage.category, modeLabel: stage.mode.label, miles: 0, hours: 0, days: 0 };
    t.miles += stage.miles;
    t.hours += stage.hours;
    t.days += stage.days;
    totals.set(stage.category, t);
  }
  return [...totals.values()];
}

const decimal = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

export function formatMiles(miles: number): string {
  return `${whole.format(miles)} Meilen`;
}

export function formatHours(hours: number): string {
  return `${decimal.format(hours)} Std.`;
}

export function formatDays(days: number): string {
  return `${decimal.format(days)} ${days === 1 ? 'Reisetag' : 'Reisetage'}`;
}
