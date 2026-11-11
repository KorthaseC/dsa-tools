import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { AtlasStateService } from './atlas-state.service';
import { AtlasViewService } from './atlas-view.service';
import { AtlasPlace, AtlasSource, TravelCategory } from './models/atlas.models';
import { DEFAULT_TRAVEL_SETTINGS, planRoute, RoutePlanResult, TravelSettings } from './routing/route-planner';

const SETTINGS_KEY = 'dsa-atlas-travel-settings';
/** Waypoints are place ids, and those mean different places in each source — one route per source. */
const waypointsKey = (source: AtlasSource | null) => `dsa-atlas-route-${source ?? 'none'}`;

/** Place ids of the journey. A round trip (start = goal) is allowed. */
export interface RouteWaypoints {
  start: number | null;
  stops: number[];
  goal: number | null;
}

const EMPTY: RouteWaypoints = { start: null, stops: [], goal: null };

/**
 * The planned journey: start, stops and goal, and how the party travels. The route itself is
 * derived and recomputes on every change. Kept in localStorage as a per-browser convenience, so a
 * planned trip survives a reload. The source never changes while this service lives: switching it
 * reloads the atlas, which destroys the workspace that provides the service.
 */
@Injectable()
export class AtlasRouteService {
  private readonly atlas = inject(AtlasStateService);
  private readonly view = inject(AtlasViewService);

  private readonly storageKey = waypointsKey(this.atlas.source());
  readonly waypointIds = signal<RouteWaypoints>(loadWaypoints(this.storageKey));
  readonly settings = signal<TravelSettings>(loadSettings());

  readonly start = computed(() => this.place(this.waypointIds().start));
  readonly goal = computed(() => this.place(this.waypointIds().goal));
  /** Stops resolved to places; ids unknown to the current dataset (e.g. after a re-import) are dropped. */
  readonly stops = computed(() => this.waypointIds().stops.map((id) => this.place(id)).filter((p): p is AtlasPlace => !!p));

  /** All waypoints in travel order. */
  readonly ordered = computed(() => [this.start(), ...this.stops(), this.goal()].filter((p): p is AtlasPlace => !!p));

  readonly result = computed<RoutePlanResult | null>(() => {
    const graph = this.atlas.graph();
    if (!graph || !this.start() || !this.goal()) return null;
    return planRoute(graph, this.ordered().map((p) => p.id), this.settings());
  });

  constructor() {
    effect(() => save(this.storageKey, this.waypointIds()));
    effect(() => save(SETTINGS_KEY, this.settings()));
  }

  setStart(id: number): void {
    this.waypointIds.update((w) => ({ ...w, start: id }));
  }

  setGoal(id: number): void {
    this.waypointIds.update((w) => ({ ...w, goal: id }));
  }

  /** Fills the start, then the goal, then adds a stop before the goal. */
  add(id: number): void {
    this.waypointIds.update((w) => {
      if (w.start === null) return { ...w, start: id };
      if (w.goal === null) return { ...w, goal: id };
      return { ...w, stops: [...w.stops, id] };
    });
  }

  removeStart(): void {
    this.waypointIds.update((w) => ({ ...w, start: null }));
  }

  removeGoal(): void {
    this.waypointIds.update((w) => ({ ...w, goal: null }));
  }

  removeStop(index: number): void {
    this.waypointIds.update((w) => ({ ...w, stops: w.stops.filter((_, i) => i !== index) }));
  }

  moveStop(index: number, delta: -1 | 1): void {
    this.waypointIds.update((w) => {
      const target = index + delta;
      if (target < 0 || target >= w.stops.length) return w;
      const stops = [...w.stops];
      [stops[index], stops[target]] = [stops[target], stops[index]];
      return { ...w, stops };
    });
  }

  reverse(): void {
    this.waypointIds.update((w) => ({ start: w.goal, stops: [...w.stops].reverse(), goal: w.start }));
  }

  clear(): void {
    this.waypointIds.set(EMPTY);
  }

  updateCategory(category: TravelCategory, patch: Partial<TravelSettings[TravelCategory]>): void {
    this.settings.update((s) => ({ ...s, [category]: { ...s[category], ...patch } }));
  }

  private place(id: number | null): AtlasPlace | null {
    return id === null ? null : (this.view.placeById().get(id) ?? null);
  }
}

function loadWaypoints(key: string): RouteWaypoints {
  const raw = load<Partial<RouteWaypoints>>(key);
  const id = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    start: id(raw?.start),
    stops: Array.isArray(raw?.stops) ? raw.stops.filter((v): v is number => id(v) !== null) : [],
    goal: id(raw?.goal),
  };
}

/** Merged into the defaults, so settings saved by an older version gain categories added later. */
function loadSettings(): TravelSettings {
  const raw = load<Partial<TravelSettings>>(SETTINGS_KEY);
  const settings = { ...DEFAULT_TRAVEL_SETTINGS };
  for (const key of Object.keys(settings) as TravelCategory[]) settings[key] = { ...settings[key], ...raw?.[key] };
  return settings;
}

function load<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null; // no storage (private mode) or garbage — start fresh
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage failures (private mode, quota)
  }
}
