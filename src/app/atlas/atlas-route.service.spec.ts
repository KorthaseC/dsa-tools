import { TestBed } from '@angular/core/testing';
import { AtlasRouteService } from './atlas-route.service';
import { AtlasStateService } from './atlas-state.service';
import { AtlasViewService } from './atlas-view.service';
import { AtlasDbService } from './data/atlas-db.service';
import { AtlasDataset, AtlasSource } from './models/atlas.models';

const KEYS = ['dsa-atlas-route-import', 'dsa-atlas-route-kartenpaket', 'dsa-atlas-travel-settings'];

/** Synthetic places — never real atlas data. Ids 1–4 exist in both sources, as they do in reality. */
function dataset(names: string[]): AtlasDataset {
  return {
    formatVersion: 1,
    sourceVersion: 'test',
    map: { width: 100, height: 100 },
    places: names.map((name, i) => ({ id: i + 1, name, x: i * 10, y: 0, type: 'c', searchable: true })),
    junctions: [],
    connections: {},
    polylines: {},
    eras: [],
    areaLayers: [],
  };
}

describe('AtlasRouteService', () => {
  let state: AtlasStateService;

  /** A fresh service as the workspace creates it after loading `source`. */
  function open(source: AtlasSource, names = ['Astadt', 'Bdorf', 'Chafen', 'Dmark']): AtlasRouteService {
    state.source.set(source);
    state.dataset.set(dataset(names));
    return TestBed.runInInjectionContext(() => new AtlasRouteService());
  }

  beforeEach(() => {
    KEYS.forEach((k) => localStorage.removeItem(k));
    TestBed.configureTestingModule({
      providers: [AtlasViewService, { provide: AtlasDbService, useValue: {} }],
    });
    state = TestBed.inject(AtlasStateService);
  });

  afterEach(() => KEYS.forEach((k) => localStorage.removeItem(k)));

  it('fills start, then goal, then adds stops', () => {
    const route = open('kartenpaket');
    route.add(1);
    route.add(2);
    route.add(3);
    expect(route.waypointIds()).toEqual({ start: 1, stops: [3], goal: 2 });
    expect(route.ordered().map((p) => p.name)).toEqual(['Astadt', 'Chafen', 'Bdorf']);
  });

  it('keeps one route per source, because the same id means different places', () => {
    const kartenpaket = open('kartenpaket');
    kartenpaket.setStart(1);
    kartenpaket.setGoal(2);
    TestBed.tick();

    const imported = open('import', ['Ort A', 'Ort B', 'Ort C', 'Ort D']);
    expect(imported.start()).toBeNull();
    expect(imported.goal()).toBeNull();

    expect(open('kartenpaket').waypointIds()).toEqual({ start: 1, stops: [], goal: 2 });
  });

  it('shares the travel settings between sources', () => {
    const first = open('kartenpaket');
    first.updateCategory('road', { dailyHours: 10 });
    TestBed.tick();

    expect(open('import').settings().road.dailyHours).toBe(10);
  });

  it('drops ids the loaded dataset does not know', () => {
    localStorage.setItem('dsa-atlas-route-import', JSON.stringify({ start: 1, stops: [99, 3], goal: 42 }));
    const route = open('import');
    expect(route.start()?.name).toBe('Astadt');
    expect(route.stops().map((p) => p.name)).toEqual(['Chafen']);
    expect(route.goal()).toBeNull();
  });

  it('starts fresh on unreadable storage and fills missing setting categories', () => {
    localStorage.setItem('dsa-atlas-route-import', '{not json');
    localStorage.setItem('dsa-atlas-travel-settings', JSON.stringify({ road: { dailyHours: 6 } }));
    const route = open('import');
    expect(route.waypointIds()).toEqual({ start: null, stops: [], goal: null });
    expect(route.settings().road.dailyHours).toBe(6);
    expect(route.settings().sea).toEqual({ enabled: false, modeId: 'cog' });
  });

  it('reverses and clears the journey', () => {
    const route = open('kartenpaket');
    route.setStart(1);
    route.add(2); // goal
    route.add(3);
    route.add(4);
    route.reverse();
    expect(route.waypointIds()).toEqual({ start: 2, stops: [4, 3], goal: 1 });
    route.clear();
    expect(route.ordered()).toEqual([]);
  });
});
