import { AtlasDataset, AtlasEdge, WayType } from '../models/atlas.models';
import { buildGraph, orientPolyline } from './graph';
import { DEFAULT_TRAVEL_SETTINGS, planRoute, TravelSettings } from './route-planner';

// Synthetic test map — never real atlas data (BYOD). 0.24 Meilen per pixel, so 125 px = 30 Meilen.
//
//   A(1) ──l 125── B(2) ──s 125── C(3)        A ──r 130── J(40000) ──r 130── C
//   │                │                        A ════m 300════ C
//   └──── (none) ────┴──f 520 (downstream)──→ D(4), back upstream as fr
const A = 1;
const B = 2;
const C = 3;
const D = 4;
const J = 40000;

function edgePair(from: number, to: number, polyline: number, length: number, way: WayType, back: WayType = way): [number, AtlasEdge, number, AtlasEdge] {
  return [from, { to, polyline, length, way }, to, { to: from, polyline, length, way: back }];
}

function fixture(): AtlasDataset {
  const connections: Record<string, AtlasEdge[]> = {};
  const add = ([a, ea, b, eb]: [number, AtlasEdge, number, AtlasEdge]) => {
    (connections[a] ??= []).push(ea);
    (connections[b] ??= []).push(eb);
  };
  add(edgePair(A, B, 1, 125, 'l'));
  add(edgePair(B, C, 2, 125, 's'));
  add(edgePair(A, J, 3, 130, 'r'));
  add(edgePair(J, C, 4, 130, 'r'));
  add(edgePair(A, C, 5, 300, 'm'));
  add(edgePair(B, D, 6, 520, 'f', 'fr'));

  return {
    formatVersion: 1,
    sourceVersion: 'test',
    map: { width: 1000, height: 1000 },
    places: [
      { id: A, name: 'Astadt', x: 0, y: 0, type: 'c', searchable: true },
      { id: B, name: 'Bdorf', x: 125, y: 0, type: 's', searchable: true },
      { id: C, name: 'Chafen', x: 250, y: 0, type: 'c', searchable: true },
      { id: D, name: 'Dmündung', x: 0, y: 500, type: 'v', searchable: true },
    ],
    junctions: [{ id: J, x: 125, y: -10 }],
    connections,
    polylines: { '1': [0, 0, 125, 0], '2': [125, 0, 250, 0] },
    eras: [],
    areaLayers: [],
  };
}

function settings(overrides: Partial<TravelSettings> = {}): TravelSettings {
  return { ...DEFAULT_TRAVEL_SETTINGS, ...overrides };
}

describe('planRoute', () => {
  const graph = buildGraph(fixture());

  it('optimises travel time, not distance: the longer Reichsstraße beats Landstraße + Pfad', () => {
    const result = planRoute(graph, [A, C], settings());
    if (!result.ok) return fail('expected a route');

    const [leg] = result.route.legs;
    expect(leg.stages.length).toBe(1); // A → J → C is one Reichsstraße stage
    expect(leg.stages[0].way).toBe('r');
    expect(leg.stages[0].nodes).toEqual([A, J, C]);
    // 260 px = 62.4 Meilen at 3.75 × 1.1 Meilen/h
    expect(result.route.miles).toBeCloseTo(62.4, 5);
    expect(result.route.hours).toBeCloseTo(62.4 / 4.125, 5);
    expect(result.route.days).toBeCloseTo(62.4 / 4.125 / 8, 5);
  });

  it('measures in the map scale of the dataset (Kartenpaket: its own Meilen per pixel)', () => {
    const scaled = buildGraph({ ...fixture(), milesPerPixel: 0.5 });
    const result = planRoute(scaled, [A, C], settings());
    if (!result.ok) return fail('expected a route');

    expect(scaled.milesPerPixel).toBe(0.5);
    expect(result.route.miles).toBeCloseTo(130, 5); // 260 px × 0.5
    expect(buildGraph(fixture()).milesPerPixel).toBeCloseTo(0.24, 10); // module map default
  });

  it('switches to the ship once sea travel is enabled', () => {
    const result = planRoute(graph, [A, C], settings({ sea: { enabled: true, modeId: 'cog' } }));
    if (!result.ok) return fail('expected a route');

    const [stage] = result.route.legs[0].stages;
    expect(stage.category).toBe('sea');
    expect(stage.mode.id).toBe('cog');
    expect(result.route.hours).toBeCloseTo(72 / 10, 5);
    // ships travel 12 h a day — not the 8 h of the walking party
    expect(result.route.days).toBeCloseTo(7.2 / 12, 5);
  });

  it('measures each stage in its own daily hours and honours a daily-hours override', () => {
    const result = planRoute(graph, [A, C], settings({ road: { enabled: true, modeId: 'foot', dailyHours: 10 } }));
    if (!result.ok) return fail('expected a route');
    expect(result.route.days).toBeCloseTo(result.route.hours / 10, 5);
  });

  it('travels rivers at half speed upstream', () => {
    const river = settings({ river: { enabled: true, modeId: 'riverBarge' } });
    const down = planRoute(graph, [B, D], river);
    const up = planRoute(graph, [D, B], river);
    if (!down.ok || !up.ok) return fail('expected both routes');

    expect(down.route.legs[0].stages[0].way).toBe('f');
    expect(up.route.legs[0].stages[0].way).toBe('fr');
    expect(up.route.hours).toBeCloseTo(down.route.hours * 2, 5);
  });

  it('reports the first leg without a connection when a category is disabled', () => {
    expect(planRoute(graph, [A, B, D], settings())).toEqual({ ok: false, failedLeg: 1 });
  });

  it('treats a mode of the wrong category as disabled', () => {
    expect(planRoute(graph, [A, B], settings({ road: { enabled: true, modeId: 'cog' } }))).toEqual({ ok: false, failedLeg: 0 });
  });

  it('chains legs through intermediate waypoints and splits stages by way type', () => {
    const result = planRoute(graph, [C, B, A], settings());
    if (!result.ok) return fail('expected a route');

    expect(result.route.legs.map((l) => [l.from, l.to])).toEqual([
      [C, B],
      [B, A],
    ]);
    expect(result.route.legs[0].stages.map((s) => s.way)).toEqual(['s']);
    expect(result.route.legs[1].stages.map((s) => s.way)).toEqual(['l']);
    expect(result.route.miles).toBeCloseTo(60, 5);
  });

  it('returns an empty route for identical start and goal', () => {
    const result = planRoute(graph, [A, A], settings());
    expect(result.ok && result.route.miles).toBe(0);
  });
});

describe('buildGraph / orientPolyline', () => {
  it('unpacks flat polylines and indexes places and junctions', () => {
    const graph = buildGraph(fixture());
    expect(graph.polylines.get(1)).toEqual([
      { x: 0, y: 0 },
      { x: 125, y: 0 },
    ]);
    expect(graph.positions.get(J)).toEqual({ x: 125, y: -10 });
    expect(graph.adjacency.get(A)!.length).toBe(3);
  });

  it('reverses a polyline digitised against the travel direction', () => {
    const line = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ];
    expect(orientPolyline(line, { x: 0, y: 0 })).toBe(line);
    expect(orientPolyline(line, { x: 10, y: 1 })).toEqual([line[1], line[0]]);
  });
});
