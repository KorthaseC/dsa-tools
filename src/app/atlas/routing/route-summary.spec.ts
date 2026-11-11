import { AtlasPlace } from '../models/atlas.models';
import { PlannedRoute, RouteStage } from './route-planner';
import { formatDays, formatMiles, summarizeRoute, totalsByCategory } from './route-summary';
import { TRAVEL_MODE_BY_ID } from './travel-modes.const';

const place = (id: number, name: string, type: AtlasPlace['type'] = 'v'): AtlasPlace => ({ id, name, type, x: 0, y: 0, searchable: true });
const places = new Map([place(1, 'Hafenstadt', 'c'), place(2, 'Wegdorf'), place(3, 'Bergfeste', 'l'), place(9, 'Großer Strom', 'w')].map((p) => [p.id, p]));

function stage(way: RouteStage['way'], nodes: number[], miles: number): RouteStage {
  const category = way === 'm' ? 'sea' : way === 'f' || way === 'fr' ? 'river' : 'road';
  const mode = TRAVEL_MODE_BY_ID.get(category === 'sea' ? 'cog' : category === 'river' ? 'riverBarge' : 'foot')!;
  return { way, category, mode, from: nodes[0], to: nodes[nodes.length - 1], nodes, steps: [], miles, hours: miles / 4, days: miles / 32 };
}

// Hafenstadt →(Reichsstraße)→ junction 40000 →(Pfad, past Wegdorf and a river node)→ Bergfeste
const route: PlannedRoute = {
  legs: [{ from: 1, to: 3, stages: [stage('r', [1, 40000], 20), stage('s', [40000, 2, 9, 3], 12)], miles: 32, hours: 8, days: 1 }],
  miles: 32,
  hours: 8,
  days: 1,
};

describe('summarizeRoute', () => {
  it('names stages that start or end at a junction after the nearest place on the way', () => {
    const [leg] = summarizeRoute(route, places);

    expect([leg.fromName, leg.toName]).toEqual(['Hafenstadt', 'Bergfeste']);
    expect(leg.stages.map((s) => [s.wayLabel, s.fromName, s.toName])).toEqual([
      ['Reichsstraße', 'Hafenstadt', 'Wegdorf'],
      ['Sonstiger Weg', 'Hafenstadt', 'Bergfeste'],
    ]);
  });

  it('lists the settlements passed, but not river nodes', () => {
    expect(summarizeRoute(route, places)[0].stages[1].via).toEqual(['Wegdorf']);
  });

  it('adds up miles per travel category', () => {
    expect(totalsByCategory(route)).toEqual([jasmine.objectContaining({ category: 'road', miles: 32, modeLabel: 'Reisegruppe zu Fuß' })]);
  });
});

describe('route formatting', () => {
  it('uses German number formatting', () => {
    expect(formatMiles(1234.4)).toBe('1.234 Meilen');
    expect(formatDays(2.25)).toBe('2,3 Reisetage');
    expect(formatDays(1)).toBe('1 Reisetag');
  });
});
