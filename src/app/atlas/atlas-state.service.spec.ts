import { TestBed } from '@angular/core/testing';
import { AtlasStateService, KARTENPAKET_PATH } from './atlas-state.service';
import { AtlasDbService } from './data/atlas-db.service';
import { AtlasDataset, AtlasMeta } from './models/atlas.models';

const SOURCE_KEY = 'dsa-tools-atlas-source';

/** Synthetic data — never real atlas data. */
function meta(sourceVersion: string): AtlasMeta {
  return { formatVersion: 1, sourceVersion, importedAt: '2026-01-01', map: { width: 10, height: 10 }, tileLayers: [], placeCount: 1 };
}

function dataset(sourceVersion: string): AtlasDataset {
  return {
    formatVersion: 1,
    sourceVersion,
    map: { width: 10, height: 10 },
    places: [{ id: 1, name: 'Astadt', x: 1, y: 1, type: 'c', searchable: true }],
    junctions: [],
    connections: {},
    polylines: {},
    eras: [],
    areaLayers: [],
    milesPerPixel: 0.5,
  };
}

describe('AtlasStateService', () => {
  let db: jasmine.SpyObj<Pick<AtlasDbService, 'getMeta' | 'getDataset'>>;
  let fetchSpy: jasmine.Spy;
  let state: AtlasStateService;

  beforeEach(() => {
    localStorage.removeItem(SOURCE_KEY);
    db = jasmine.createSpyObj('AtlasDbService', ['getMeta', 'getDataset']);
    db.getMeta.and.resolveTo(undefined);
    db.getDataset.and.resolveTo(undefined);
    fetchSpy = spyOn(window, 'fetch').and.callFake(async (url) => {
      const body = String(url).endsWith('meta.json') ? meta('Kartenpaket') : dataset('Kartenpaket');
      return new Response(JSON.stringify(body));
    });
    TestBed.configureTestingModule({ providers: [{ provide: AtlasDbService, useValue: db }] });
    state = TestBed.inject(AtlasStateService);
  });

  afterEach(() => localStorage.removeItem(SOURCE_KEY));

  it('shows the import screen when nothing is chosen and nothing is imported', async () => {
    await state.load();
    expect(state.status()).toBe('empty');
    expect(state.source()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('loads a stored import', async () => {
    db.getMeta.and.resolveTo(meta('8.1.1'));
    db.getDataset.and.resolveTo(dataset('8.1.1'));
    await state.load();
    expect(state.status()).toBe('ready');
    expect(state.source()).toBe('import');
    expect(state.graph()?.milesPerPixel).toBe(0.5);
  });

  it('switches to the Kartenpaket and remembers the choice for the next visit', async () => {
    await state.useKartenpaket();
    expect(state.status()).toBe('ready');
    expect(state.source()).toBe('kartenpaket');
    expect(state.meta()?.sourceVersion).toBe('Kartenpaket');
    expect(fetchSpy).toHaveBeenCalledWith(`${KARTENPAKET_PATH}/dataset.json`, { cache: 'no-cache' });

    const nextVisit = TestBed.runInInjectionContext(() => new AtlasStateService());
    await nextVisit.load();
    expect(nextVisit.source()).toBe('kartenpaket');
    expect(db.getMeta).not.toHaveBeenCalled();
  });

  it('switches back to the import, or to the import screen if there is none', async () => {
    await state.useKartenpaket();
    await state.useImport();
    expect(state.status()).toBe('empty');
    expect(state.dataset()).toBeNull();
    expect(localStorage.getItem(SOURCE_KEY)).toBe('import');
  });

  it('reports a Kartenpaket that cannot be fetched', async () => {
    fetchSpy.and.resolveTo(new Response('', { status: 404 }));
    await state.useKartenpaket();
    expect(state.status()).toBe('error');
    expect(state.error()).toContain('HTTP 404');
  });

  it('reports unreadable stored data', async () => {
    db.getMeta.and.rejectWith(new Error('kaputt'));
    await state.load();
    expect(state.status()).toBe('error');
    expect(state.error()).toContain('kaputt');
  });
});
