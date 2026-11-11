import { computed, DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { fetchKartenpaket } from '../atlas-state.service';
import { AtlasDataset, AtlasMeta, Point } from '../models/atlas.models';
import { buildGraph } from '../routing/graph';
import { checkNetwork } from './check-network';
import { formatDataset } from './dataset-format';
import { ApiResult, EditorApi } from './editor-api';
import { EditorNode, EditorWay, indexNodes, indexWays, networkStats } from './network';
import { NetworkIndex, SnapTarget } from './network-index';
import { DrawnWayType, EditorOp, LoggedOp, orientedEnds, replay, ReplayResult, WayAnchor } from './ops';

export type EditorSelection = { kind: 'node'; id: number } | { kind: 'way'; polyline: number };

/**
 * `select`: click to pick, drag the picked node. `add`: a click on the map places a new place.
 * `draw`: clicks draw a way (see {@link Drawing}).
 */
export type EditorMode = 'select' | 'add' | 'draw';

/**
 * A way being drawn. A new way starts at the first click (a node, a spot on a way, or open ground)
 * and ends at the next click on a node or a way — or on open ground when finished by hand. A
 * redrawn way keeps its two nodes; the clicks are only its new course in between.
 */
export interface Drawing {
  target: { kind: 'new' } | { kind: 'reshape'; polyline: number };
  start: { anchor: WayAnchor; at: Point } | null;
  points: Point[];
}

const LOG_KEY = 'dsa-atlas-editor-log';

/**
 * Only this many of the latest changes can be taken back. Undoing something older would replay
 * everything after it on a different base — with several people editing, that tears holes into
 * their work; an old mistake is corrected by simply editing it again.
 */
export const UNDO_WINDOW = 10;
const AUTHOR_KEY = 'dsa-atlas-editor-author';

/** How often the shared log is asked for news. */
const POLL_MS = 3000;
/** How long the note about someone else's change stays. */
const NOTICE_MS = 8000;

/** The change log, tied to the base it was made on: a new base (after an export went live) starts a new log. */
interface StoredLog {
  revision: number;
  ops: LoggedOp[];
}

/**
 * - `local`: no shared log here (local `start:dev`): the log lives in this browser only.
 * - `live`: shared log on the server, changes go there and others' changes come in.
 * - `offline`: there should be a shared log but it does not answer; changes wait and are sent later.
 */
export type EditorConnection = 'loading' | 'local' | 'live' | 'offline';

/** A change made here that the server has not confirmed yet. */
type PendingOp = Omit<LoggedOp, 'seq'>;

/**
 * State of the Kartenpaket dataset editor (dev build only): the shipped dataset as the base, the
 * change log on top, and the current dataset replayed from both.
 *
 * The log is shared through the server (see EditorApi): the server hands out the seqs, so everyone
 * replays the same order. A change shows at once — at the end of the log, as pending — and takes its
 * place once the server confirmed it; others' changes come in by polling. Without a server the log
 * stays in this browser.
 */
@Injectable()
export class AtlasEditorStore {
  private readonly api = inject(EditorApi);

  readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  readonly error = signal<string | null>(null);
  readonly meta = signal<AtlasMeta | null>(null);
  readonly base = signal<AtlasDataset | null>(null);
  /** The confirmed log (live) or this browser's log (local), in seq order. */
  readonly log = signal<LoggedOp[]>([]);
  /** Changes made here, waiting for the server, in order. */
  readonly pending = signal<PendingOp[]>([]);
  readonly connection = signal<EditorConnection>('loading');
  /** Why the shared log did not answer last time. */
  readonly connectionError = signal<string | null>(null);
  /** The latest change others made, for a short note. */
  readonly notice = signal<string | null>(null);
  /** A change of ours the server refused. */
  readonly rejection = signal<string | null>(null);
  /** A log kept in this browser before the shared log was there; it can be handed over once. */
  readonly backlog = signal<LoggedOp[]>([]);
  readonly author = signal(readStorage(AUTHOR_KEY) ?? '');

  readonly mode = signal<EditorMode>('select');
  /** Where a new place will go (add mode), until it is named and created. */
  readonly draft = signal<Point | null>(null);
  /** Moving a node drags the ends of its ways along. */
  readonly dragWays = signal(true);
  readonly showLabels = signal(false);
  readonly drawing = signal<Drawing | null>(null);
  /** Type of the next drawn way. */
  readonly drawType = signal<DrawnWayType>('l');
  /** What a click at the pointer would dock to while a new way is drawn; null off the map. */
  readonly snap = signal<SnapTarget | null>(null);
  readonly selection = signal<EditorSelection | null>(null);
  /** How many ways lay on top of each other where the selected way was clicked. */
  readonly stacked = signal(1);
  /** A request for the map to show these points; a new object each time, so equal targets still fire. */
  readonly focusRequest = signal<{ points: Point[] } | null>(null);

  private readonly lastSeq = computed(() => this.log().at(-1)?.seq ?? 0);
  /** The confirmed log with the pending changes behind it, numbered on from the last confirmed seq. */
  private readonly fullLog = computed<LoggedOp[]>(() => {
    const last = this.lastSeq();
    return [...this.log(), ...this.pending().map((p, i) => ({ seq: last + 1 + i, ...p }))];
  });
  private readonly replayed = computed(() => {
    const base = this.base();
    return base ? replay(base, this.fullLog()) : null;
  });
  readonly dataset = computed(() => this.replayed()?.dataset ?? null);
  /** Log lines, newest first; `pending` ones are not confirmed by the server yet (their seq may still change). */
  readonly entries = computed(() => {
    const byseq = new Map(this.fullLog().map((l) => [l.seq, l]));
    const last = this.lastSeq();
    return [...(this.replayed()?.entries ?? [])].reverse().map((entry) => ({ ...entry, logged: byseq.get(entry.seq)!, pending: entry.seq > last }));
  });
  /** The browser log can go to the server only while nobody has edited live yet. */
  readonly canImportBacklog = computed(() => this.backlog().length > 0 && this.log().length === 0 && this.pending().length === 0);
  /** The changes that can still be taken back: the latest UNDO_WINDOW ones (undos do not count), if they took effect. */
  readonly undoable = computed(() => {
    const latest = this.log()
      .filter((l) => l.op.type !== 'revert')
      .slice(-UNDO_WINDOW)
      .map((l) => l.seq);
    const done = new Map((this.replayed()?.entries ?? []).map((e) => [e.seq, !e.reverted && !e.conflict]));
    return new Set(latest.filter((seq) => done.get(seq)));
  });
  /** Whether anything took effect: replay hands back the base itself when every change was taken back. */
  readonly changed = computed(() => this.dataset() !== this.base());

  readonly graph = computed(() => {
    const dataset = this.dataset();
    return dataset ? buildGraph(dataset) : null;
  });
  readonly nodes = computed(() => {
    const dataset = this.dataset();
    return dataset ? indexNodes(dataset) : new Map<number, EditorNode>();
  });
  readonly ways = computed(() => {
    const dataset = this.dataset();
    return dataset ? indexWays(dataset) : new Map<number, EditorWay>();
  });
  /** Ways and nodes by area, for lookups under the pointer. */
  readonly index = computed(() => {
    const dataset = this.dataset();
    return dataset ? new NetworkIndex(dataset.polylines, this.nodes().values()) : null;
  });
  readonly stats = computed(() => {
    const dataset = this.dataset();
    return dataset ? networkStats(dataset, this.ways()) : null;
  });
  readonly findings = computed(() => {
    const base = this.base();
    const dataset = this.dataset();
    return base && dataset ? checkNetwork(base, dataset) : [];
  });

  readonly selectedNode = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'node' ? (this.nodes().get(selection.id) ?? null) : null;
  });
  readonly selectedWay = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'way' ? (this.ways().get(selection.polyline) ?? null) : null;
  });
  /** The ways meeting at the selected node. */
  readonly nodeWays = computed(() => {
    const node = this.selectedNode();
    if (!node) return [];
    return [...this.ways().values()].filter((w) => w.from === node.id || w.to === node.id);
  });

  private poll: ReturnType<typeof setInterval> | undefined;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private syncing = false;
  private pullWanted = false;

  constructor() {
    effect(() => writeStorage(AUTHOR_KEY, this.author()));
    effect(() => {
      // Only a browser-only log is kept here; the shared one lives on the server.
      const base = this.base();
      if (base && this.connection() === 'local') writeStorage(LOG_KEY, JSON.stringify({ revision: base.revision ?? 0, ops: this.log() } satisfies StoredLog));
    });
    inject(DestroyRef).onDestroy(() => {
      clearInterval(this.poll);
      clearTimeout(this.noticeTimer);
    });
  }

  /** Browser-only: call it after the first render (the page is prerendered without data). */
  async load(): Promise<void> {
    try {
      const { meta, dataset } = await fetchKartenpaket();
      await this.init(meta, dataset);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
      this.status.set('error');
    }
  }

  /**
   * Takes the base and finds out where the log lives: on the server if one answers, else in this
   * browser. A server that should be there but fails is retried while working on.
   */
  async init(meta: AtlasMeta, dataset: AtlasDataset, options: { poll?: boolean } = {}): Promise<void> {
    const revision = dataset.revision ?? 0;
    const stored = readLog(revision);
    const remote = await this.api.log(revision, 0);
    this.meta.set(meta);
    if (remote.kind === 'absent') {
      this.connection.set('local');
      this.log.set(stored);
    } else {
      if (remote.kind === 'ok') {
        this.log.set(sorted(remote.value.ops));
        this.connection.set('live');
      } else {
        this.offline(remote);
        this.pullWanted = true;
      }
      this.backlog.set(stored);
      if (options.poll ?? true) this.poll = setInterval(() => this.tick(), POLL_MS);
    }
    this.base.set(dataset);
    this.status.set('ready');
  }

  /** Records a change; returns its seq (live: provisional, until the server confirmed it). */
  apply(op: EditorOp): number {
    const entry = { author: this.author().trim().slice(0, 60) || 'unbekannt', at: new Date().toISOString(), op };
    if (this.connection() === 'local') {
      const seq = this.lastSeq() + 1;
      this.log.update((log) => [...log, { seq, ...entry }]);
      return seq;
    }
    this.pending.update((pending) => [...pending, entry]);
    void this.sync();
    return this.lastSeq() + this.pending().length;
  }

  /**
   * Sends the pending changes one by one, then asks for news if wanted. One request at a time:
   * a confirmed change and everything before it always arrive together, so a change never shows
   * twice (pending and confirmed) and the order is the server's.
   */
  async sync(pull = false): Promise<void> {
    if (this.connection() === 'local') return;
    this.pullWanted ||= pull;
    if (this.syncing) return;
    this.syncing = true;
    try {
      for (;;) {
        if (this.pending().length) {
          if (!(await this.sendFirst())) return;
        } else if (this.pullWanted) {
          this.pullWanted = false;
          if (!(await this.pull())) return;
        } else return;
      }
    } finally {
      this.syncing = false;
    }
  }

  /** Hands the browser log over to the server (only into a revision nobody edited live yet). */
  async importBacklog(): Promise<void> {
    const base = this.base();
    if (!base || !this.canImportBacklog()) return;
    const result = await this.api.import(
      base.revision ?? 0,
      this.backlog().map(({ author, at, op }) => ({ author, at, op })),
    );
    if (result.kind === 'ok') {
      this.merge(result.value.ops);
      this.discardBacklog();
    } else if (result.kind === 'rejected') {
      this.rejection.set(`Übernahme abgelehnt: ${result.error}`);
    } else {
      this.rejection.set('Übernahme fehlgeschlagen: keine Verbindung zum Server');
    }
  }

  /** Forgets the browser log. */
  discardBacklog(): void {
    removeStorage(LOG_KEY);
    this.backlog.set([]);
  }

  private tick(): void {
    // A hidden tab does not need news; it catches up on the first tick it is seen again.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    void this.sync(true);
  }

  /** Sends the oldest pending change. False when the server could not be reached (it stays pending). */
  private async sendFirst(): Promise<boolean> {
    const first = this.pending()[0];
    const since = this.lastSeq();
    const result = await this.api.post({ revision: this.base()?.revision ?? 0, since, author: first.author, op: first.op });
    if (result.kind === 'ok') {
      const before = this.replayed();
      const others = this.merge(result.value.ops, result.value.seq);
      this.pending.update((pending) => pending.slice(1));
      this.followSelection(before, since + 1, result.value.seq);
      this.announce(others);
      this.online();
      return true;
    }
    if (result.kind === 'rejected') {
      // A refused change is dropped; later ones that built on it end up as conflicts.
      this.pending.update((pending) => pending.slice(1));
      this.rejection.set(`Änderung nicht gespeichert: ${result.error}`);
      return true;
    }
    this.offline(result);
    return false;
  }

  private async pull(): Promise<boolean> {
    const result = await this.api.log(this.base()?.revision ?? 0, this.lastSeq());
    if (result.kind !== 'ok') {
      this.offline(result);
      return false;
    }
    this.announce(this.merge(result.value.ops));
    this.online();
    return true;
  }

  /** Adds the confirmed entries this editor does not have yet; returns the ones others made (all but `own`). */
  private merge(ops: LoggedOp[], own?: number): LoggedOp[] {
    const last = this.lastSeq();
    const fresh = sorted(ops).filter((l) => l.seq > last);
    if (fresh.length) this.log.update((log) => [...log, ...fresh]);
    return fresh.filter((l) => l.seq !== own);
  }

  /** Notes others' changes for a few seconds. Call it once the log is complete again (it replays). */
  private announce(others: LoggedOp[]): void {
    if (!others.length) return;
    const authors = [...new Set(others.map((l) => l.author))].join(', ');
    const latest = others.at(-1)!;
    const text = this.replayed()?.entries.find((e) => e.seq === latest.seq)?.text ?? '';
    this.notice.set(others.length === 1 ? `${authors}: ${text}` : `${others.length} neue Änderungen von ${authors}, zuletzt: ${text}`);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), NOTICE_MS);
  }

  /**
   * A place or way added here gets its id on replay, in log order. When others' changes came in
   * before ours, the id moves — the selection follows it.
   */
  private followSelection(before: ReplayResult | null, provisional: number, seq: number): void {
    const selection = this.selection();
    const after = this.replayed();
    if (!selection || !before || !after || provisional === seq) return;
    if (selection.kind === 'node' && before.addedIds.get(provisional) === selection.id) {
      const id = after.addedIds.get(seq);
      if (id !== undefined) this.selection.set({ kind: 'node', id });
    }
    if (selection.kind === 'way' && before.addedWays.get(provisional) === selection.polyline) {
      const polyline = after.addedWays.get(seq);
      if (polyline !== undefined) this.selection.set({ kind: 'way', polyline });
    }
  }

  private online(): void {
    this.connection.set('live');
    this.connectionError.set(null);
  }

  private offline(result: ApiResult<unknown>): void {
    this.connection.set('offline');
    this.connectionError.set('error' in result ? result.error : 'kein gemeinsames Protokoll');
  }

  /** Takes back one of the latest changes (see UNDO_WINDOW); older ones are not taken back. */
  undo(seq: number): void {
    if (this.undoable().has(seq)) this.apply({ type: 'revert', seq });
  }

  /** Starts drawing a new way, or redrawing the course of an existing one. */
  startDrawing(target: Drawing['target']): void {
    this.mode.set('draw');
    this.draft.set(null);
    this.drawing.set({ target, start: null, points: [] });
    if (target.kind === 'new') this.selection.set(null);
  }

  /**
   * A click while drawing. `anchor` says what was hit: a node, a way, or open ground. For a new
   * way the first click is its start and a node or way ends it; everything else is a point.
   */
  drawClick(anchor: WayAnchor, at: Point): void {
    const drawing = this.drawing();
    if (!drawing) return;
    if (drawing.target.kind === 'new') {
      if (!drawing.start) return this.drawing.set({ ...drawing, start: { anchor, at } });
      if ('node' in anchor || 'way' in anchor) return this.finishDrawing({ anchor, at });
    }
    const last = drawing.points.at(-1) ?? (drawing.target.kind === 'new' ? drawing.start?.at : undefined);
    if (last && last.x === at.x && last.y === at.y) return; // the second click of a double click
    this.drawing.set({ ...drawing, points: [...drawing.points, at] });
  }

  undoDrawPoint(): void {
    const drawing = this.drawing();
    if (!drawing) return;
    if (drawing.points.length) this.drawing.set({ ...drawing, points: drawing.points.slice(0, -1) });
    else if (drawing.target.kind === 'new') this.drawing.set({ ...drawing, start: null });
  }

  /**
   * Records the drawn way. Without `end` a new way ends at its last point, on open ground (a new
   * junction). A redrawn way runs from whichever of its nodes is nearer to the first point.
   */
  finishDrawing(end?: { anchor: WayAnchor; at: Point }): void {
    const drawing = this.drawing();
    if (!drawing) return;
    const flat = (points: Point[]) => points.flatMap((p) => [p.x, p.y]);
    if (drawing.target.kind === 'new') {
      const points = [...drawing.points];
      const last = end ?? (points.length ? { anchor: { ...points.at(-1)! }, at: points.pop()! } : null);
      if (!drawing.start || !last) return this.cancelDrawing();
      const seq = this.apply({ type: 'way.add', from: drawing.start.anchor, to: last.anchor, way: this.drawType(), points: flat(points) });
      this.cancelDrawing();
      const polyline = this.replayed()?.addedWays.get(seq);
      if (polyline !== undefined && this.ways().has(polyline)) this.select({ kind: 'way', polyline });
      return;
    }
    const polyline = drawing.target.polyline;
    const way = this.ways().get(polyline);
    const a = way && this.nodes().get(way.from);
    const b = way && this.nodes().get(way.to);
    if (a && b && drawing.points.length) {
      const first = drawing.points[0];
      const from = Math.hypot(first.x - a.x, first.y - a.y) <= Math.hypot(first.x - b.x, first.y - b.y) ? a.id : b.id;
      this.apply({ type: 'way.reshape', polyline, from, points: flat(drawing.points) });
    }
    this.cancelDrawing();
    this.select({ kind: 'way', polyline });
  }

  /**
   * Records an edited course of a way, given as all its points in stored order: the vertices
   * dragged on the map. The two ends stay on their nodes whatever the course says.
   */
  reshapeWay(polyline: number, course: Point[]): void {
    const dataset = this.dataset();
    const ends = dataset && orientedEnds(dataset, polyline);
    if (!ends || course.length < 2) return;
    this.apply({ type: 'way.reshape', polyline, from: ends[0], points: course.slice(1, -1).flatMap((p) => [p.x, p.y]) });
  }

  cancelDrawing(): void {
    this.drawing.set(null);
    this.mode.set('select');
  }

  /** Creates the drafted place and selects it. */
  addPlace(name: string, placeType: Extract<EditorOp, { type: 'place.add' }>['placeType']): void {
    const at = this.draft();
    if (!at || !name.trim()) return;
    const seq = this.apply({ type: 'place.add', name, placeType, x: at.x, y: at.y });
    this.draft.set(null);
    this.mode.set('select');
    const id = this.replayed()?.addedIds.get(seq);
    if (id !== undefined) this.select({ kind: 'node', id });
  }

  select(selection: EditorSelection | null, options: { focus?: boolean; stacked?: number } = {}): void {
    this.selection.set(selection);
    this.stacked.set(options.stacked ?? 1);
    if (!selection || !options.focus) return;
    const node = selection.kind === 'node' ? this.nodes().get(selection.id) : undefined;
    const points: Point[] = node ? [node] : selection.kind === 'way' ? (this.graph()?.polylines.get(selection.polyline) ?? []) : [];
    if (points.length) this.focusRequest.set({ points });
  }

  /**
   * dataset.json as the shipped file is laid out. With changes, the revision goes up by one — once
   * that file is live (and the dev build uses it as its base), the log starts over.
   */
  exportDataset(): string | null {
    const dataset = this.dataset();
    if (!dataset) return null;
    if (!this.changed()) return formatDataset(dataset);
    const { formatVersion, revision, ...rest } = dataset;
    return formatDataset({ formatVersion, revision: (revision ?? 0) + 1, ...rest });
  }

  /** meta.json with the current place count. */
  exportMeta(): string | null {
    const meta = this.meta();
    const stats = this.stats();
    return meta && stats ? JSON.stringify({ ...meta, placeCount: stats.places }, null, 1) + '\n' : null;
  }
}

function sorted(ops: LoggedOp[]): LoggedOp[] {
  return [...ops].sort((a, b) => a.seq - b.seq);
}

function readLog(revision: number): LoggedOp[] {
  try {
    const stored = JSON.parse(readStorage(LOG_KEY) ?? 'null') as StoredLog | null;
    return stored?.revision === revision && Array.isArray(stored.ops) ? stored.ops : [];
  } catch {
    return [];
  }
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // nothing stored then
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // private mode / quota: the log just does not survive a reload
  }
}
