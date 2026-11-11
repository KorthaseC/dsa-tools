import { TestBed } from '@angular/core/testing';
import { AtlasDataset, AtlasMeta } from '../models/atlas.models';
import { AtlasEditorStore } from './atlas-editor.store';
import { ApiResult, EditorApi, PostedOp } from './editor-api';
import { EditorOp, LoggedOp } from './ops';

// Synthetic test map — never real atlas data. Way 1 is stored from B to A (against the node order).
function base(): AtlasDataset {
  return {
    formatVersion: 1,
    sourceVersion: 'test',
    map: { width: 100, height: 100 },
    places: [
      { id: 1, name: 'Astadt', x: 0, y: 0, type: 'c', searchable: true },
      { id: 2, name: 'Bdorf', x: 20, y: 0, type: 's', searchable: true },
    ],
    junctions: [],
    connections: {
      '1': [{ to: 2, polyline: 1, length: 20, way: 'l' }],
      '2': [{ to: 1, polyline: 1, length: 20, way: 'l' }],
    },
    polylines: { '1': [20, 0, 10, 5, 0, 0] },
    eras: [],
    areaLayers: [],
  };
}

const META: AtlasMeta = { formatVersion: 1, sourceVersion: 'test', importedAt: '', map: { width: 100, height: 100 }, tileLayers: [], placeCount: 2 };
const LOG_KEY = 'dsa-atlas-editor-log';
const AUTHOR_KEY = 'dsa-atlas-editor-author';

/** The shared log as the server keeps it, in memory; `state` switches it off or away. */
class FakeApi implements Pick<EditorApi, 'log' | 'post' | 'import'> {
  server: LoggedOp[] = [];
  state: 'absent' | 'up' | 'down' = 'up';
  refuse: string | null = null;
  posts: PostedOp[] = [];

  /** A change someone else made. */
  foreign(author: string, op: EditorOp): void {
    this.server.push({ seq: this.server.length + 1, author, at: '2026-11-11T10:00:00.000Z', op });
  }

  async log(_revision: number, since: number): Promise<ApiResult<{ ops: LoggedOp[] }>> {
    return this.answer(() => ({ ops: this.since(since) }));
  }

  async post(body: PostedOp): Promise<ApiResult<{ seq: number; ops: LoggedOp[] }>> {
    this.posts.push(body);
    if (this.state === 'up' && this.refuse) return { kind: 'rejected', status: 409, error: this.refuse };
    return this.answer(() => {
      const seq = this.server.length + 1;
      this.server.push({ seq, author: body.author, at: '2026-11-11T10:00:00.000Z', op: body.op });
      return { seq, ops: this.since(body.since) };
    });
  }

  async import(_revision: number, ops: Omit<LoggedOp, 'seq'>[]): Promise<ApiResult<{ ops: LoggedOp[] }>> {
    return this.answer(() => {
      this.server = ops.map((o, i) => ({ seq: i + 1, ...o }));
      return { ops: this.server };
    });
  }

  private since(since: number): LoggedOp[] {
    return this.server.filter((l) => l.seq > since);
  }

  private answer<T>(value: () => T): ApiResult<T> {
    if (this.state === 'absent') return { kind: 'absent' };
    if (this.state === 'down') return { kind: 'unreachable', error: 'HTTP 502' };
    return { kind: 'ok', value: value() };
  }
}

/** Lets the pending requests of the fake server finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve));
const rename = (name: string): EditorOp => ({ type: 'place.rename', id: 1, name });

describe('AtlasEditorStore', () => {
  let store: AtlasEditorStore;
  let api: FakeApi;

  beforeEach(() => {
    localStorage.removeItem(LOG_KEY);
    localStorage.removeItem(AUTHOR_KEY);
    api = new FakeApi();
    TestBed.configureTestingModule({ providers: [AtlasEditorStore, { provide: EditorApi, useValue: api }] });
    store = TestBed.inject(AtlasEditorStore);
  });

  afterEach(() => [LOG_KEY, AUTHOR_KEY].forEach((key) => localStorage.removeItem(key)));

  describe('without a server', () => {
    beforeEach(async () => {
      api.state = 'absent';
      await store.init(META, base(), { poll: false });
    });

    it('keeps the log in this browser', () => {
      expect(store.connection()).toBe('local');
      store.apply(rename('Neu'));
      expect(store.log().length).toBe(1);
      TestBed.tick();
      expect(JSON.parse(localStorage.getItem(LOG_KEY)!).ops.length).toBe(1);
    });

    it('records dragged vertices as a new course, in the stored direction', () => {
      store.reshapeWay(1, [
        { x: 20, y: 0 },
        { x: 10, y: -5 },
        { x: 5, y: -3 },
        { x: 0, y: 0 },
      ]);
      expect(store.log()[0].op).toEqual({ type: 'way.reshape', polyline: 1, from: 2, points: [10, -5, 5, -3] });
      expect(store.dataset()!.polylines[1]).toEqual([20, 0, 10, -5, 5, -3, 0, 0]);
    });

    it('keeps the ends on their nodes whatever the course says', () => {
      store.reshapeWay(1, [
        { x: 25, y: 4 },
        { x: 0, y: 3 },
      ]);
      expect(store.dataset()!.polylines[1]).toEqual([20, 0, 0, 0]);
    });

    it('takes back only the latest changes; undos do not use up the window', () => {
      for (let i = 0; i < 12; i++) store.apply(rename(`Astadt ${i}`));
      expect([...store.undoable()]).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
      store.undo(2);
      expect(store.log().length).toBe(12); // too old: nothing recorded
      store.undo(12);
      expect(store.dataset()!.places[0].name).toBe('Astadt 10');
      expect([...store.undoable()]).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
      store.undo(12); // already taken back
      expect(store.log().length).toBe(13);
    });

    it('remembers how many ways lay where a way was picked, until the next selection', () => {
      store.select({ kind: 'way', polyline: 1 }, { stacked: 3 });
      expect(store.stacked()).toBe(3);
      store.select({ kind: 'node', id: 1 });
      expect(store.stacked()).toBe(1);
    });
  });

  describe('with the shared log', () => {
    it('starts from the log on the server', async () => {
      api.foreign('Bert', rename('Bertstadt'));
      await store.init(META, base(), { poll: false });
      expect(store.connection()).toBe('live');
      expect(store.dataset()!.places[0].name).toBe('Bertstadt');
    });

    it('shows a change at once and keeps it once the server confirmed it', async () => {
      await store.init(META, base(), { poll: false });
      store.author.set('Anna');
      store.apply(rename('Annastadt'));
      expect(store.pending().length).toBe(1);
      expect(store.dataset()!.places[0].name).toBe('Annastadt');
      expect(store.entries()[0].pending).toBeTrue();
      await settle();
      expect(store.pending().length).toBe(0);
      expect(store.log().map((l) => [l.seq, l.author])).toEqual([[1, 'Anna']]);
      expect(store.entries()[0].pending).toBeFalse();
      expect(store.notice()).toBeNull(); // our own change is no news
    });

    it('takes in what others did meanwhile, in the server order, and says so', async () => {
      await store.init(META, base(), { poll: false });
      api.foreign('Bert', { type: 'place.setType', id: 2, placeType: 'c' });
      store.apply(rename('Annastadt'));
      await settle();
      expect(store.log().map((l) => [l.seq, l.author])).toEqual([
        [1, 'Bert'],
        [2, 'unbekannt'],
      ]);
      expect(store.dataset()!.places[1].type).toBe('c');
      expect(store.notice()).toContain('Bert');
      expect(api.posts[0].since).toBe(0);
    });

    it('polls for news', async () => {
      await store.init(META, base(), { poll: false });
      api.foreign('Bert', rename('Bertstadt'));
      await store.sync(true);
      expect(store.dataset()!.places[0].name).toBe('Bertstadt');
      expect(store.notice()).toBe('Bert: „Astadt“ umbenannt in „Bertstadt“');
    });

    it('keeps the selection on a new place whose id moved behind others’ new places', async () => {
      await store.init(META, base(), { poll: false });
      api.foreign('Bert', { type: 'place.add', name: 'Bertdorf', placeType: 's', x: 50, y: 50 });
      store.draft.set({ x: 10, y: 10 });
      store.addPlace('Annadorf', 's');
      expect(store.selectedNode()?.place?.name).toBe('Annadorf');
      await settle();
      expect(store.selectedNode()?.place?.name).toBe('Annadorf');
      expect(store.dataset()!.places.map((p) => p.name)).toEqual(['Astadt', 'Bdorf', 'Bertdorf', 'Annadorf']);
    });

    it('drops a change the server refuses and says why', async () => {
      await store.init(META, base(), { poll: false });
      api.refuse = 'zu alt';
      store.apply(rename('Annastadt'));
      await settle();
      expect(store.pending().length).toBe(0);
      expect(store.log().length).toBe(0);
      expect(store.dataset()!.places[0].name).toBe('Astadt');
      expect(store.rejection()).toContain('zu alt');
    });

    it('keeps changes while the server is away and sends them when it is back', async () => {
      await store.init(META, base(), { poll: false });
      api.state = 'down';
      store.apply(rename('A1'));
      store.apply(rename('A2'));
      await settle();
      expect(store.connection()).toBe('offline');
      expect(store.connectionError()).toBe('HTTP 502');
      expect(store.pending().length).toBe(2);
      expect(store.dataset()!.places[0].name).toBe('A2');
      api.state = 'up';
      await store.sync(true);
      expect(store.connection()).toBe('live');
      expect(store.pending().length).toBe(0);
      expect(api.server.map((l) => (l.op as { name: string }).name)).toEqual(['A1', 'A2']);
    });

    it('waits for a server that does not answer at the start', async () => {
      api.state = 'down';
      api.foreign('Bert', rename('Bertstadt'));
      await store.init(META, base(), { poll: false });
      expect(store.connection()).toBe('offline');
      api.state = 'up';
      await store.sync();
      expect(store.dataset()!.places[0].name).toBe('Bertstadt');
    });

    it('hands over a browser log while nobody edited live, keeping its order', async () => {
      const ops: LoggedOp[] = [
        { seq: 1, author: 'Anna', at: '2026-11-01T10:00:00.000Z', op: rename('A1') },
        { seq: 2, author: 'Anna', at: '2026-11-01T10:01:00.000Z', op: rename('A2') },
        { seq: 3, author: 'Anna', at: '2026-11-01T10:02:00.000Z', op: { type: 'revert', seq: 2 } },
      ];
      localStorage.setItem(LOG_KEY, JSON.stringify({ revision: 0, ops }));
      await store.init(META, base(), { poll: false });
      expect(store.canImportBacklog()).toBeTrue();
      await store.importBacklog();
      expect(store.log().length).toBe(3);
      expect(store.dataset()!.places[0].name).toBe('A1');
      expect(store.backlog().length).toBe(0);
      expect(localStorage.getItem(LOG_KEY)).toBeNull();
    });

    it('does not offer to hand over a browser log once others edited live', async () => {
      localStorage.setItem(LOG_KEY, JSON.stringify({ revision: 0, ops: [{ seq: 1, author: 'Anna', at: '', op: rename('A1') }] }));
      api.foreign('Bert', rename('Bertstadt'));
      await store.init(META, base(), { poll: false });
      expect(store.backlog().length).toBe(1);
      expect(store.canImportBacklog()).toBeFalse();
      store.discardBacklog();
      expect(localStorage.getItem(LOG_KEY)).toBeNull();
    });

    it('never writes the shared log into this browser', async () => {
      await store.init(META, base(), { poll: false });
      store.apply(rename('Annastadt'));
      await settle();
      TestBed.tick();
      expect(localStorage.getItem(LOG_KEY)).toBeNull();
    });
  });
});
