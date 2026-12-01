import { computed, inject, Injectable, signal } from '@angular/core';
import { AtlasDbService } from './data/atlas-db.service';
import { AtlasDataset, AtlasMeta, AtlasSource } from './models/atlas.models';
import { buildGraph } from './routing/graph';

/** Where the shipped Kartenpaket data lives (dataset.json, meta.json, fanprojekt-logo.webp). */
export const KARTENPAKET_PATH = 'assets/atlas/kartenpaket';
/**
 * Where the Kartenpaket tiles (Kramer map) are served from: a folder on our server, uploaded once and
 * not part of the app deploy (see "Atlas map tiles" in the README). The folder name carries a version:
 * the server lets browsers cache the tiles for good, and dataset.json's coordinates belong to exactly
 * this map, so changed tiles get a new folder (kramer-v2, …) and this constant changes with them.
 */
export const KARTENPAKET_TILES = '/atlas-tiles/kramer-v1';
const SOURCE_KEY = 'dsa-tools-atlas-source';

/**
 * - checking: not looked into IndexedDB yet (always the state during prerender)
 * - empty:    no import yet → show the import screen
 * - ready:    data loaded → show the map
 * - error:    IndexedDB unavailable or the stored data unreadable
 */
export type AtlasStatus = 'checking' | 'empty' | 'ready' | 'error';

@Injectable({ providedIn: 'root' })
export class AtlasStateService {
  private readonly db = inject(AtlasDbService);

  readonly status = signal<AtlasStatus>('checking');
  readonly error = signal<string | null>(null);
  readonly meta = signal<AtlasMeta | null>(null);
  readonly dataset = signal<AtlasDataset | null>(null);
  /** Which map is loaded: the user's import or the shipped Kartenpaket map. */
  readonly source = signal<AtlasSource | null>(null);

  /** The routing graph, rebuilt only when a new dataset is loaded. */
  readonly graph = computed(() => {
    const dataset = this.dataset();
    return dataset ? buildGraph(dataset) : null;
  });

  /**
   * Loads the map the user chose last: the Kartenpaket map, or else a stored import (if any).
   * Browser-only — call it from `afterNextRender`, never from a constructor or ngOnInit, which also
   * run during prerender (no IndexedDB, no fetch of assets there).
   */
  async load(): Promise<void> {
    this.status.set('checking');
    this.error.set(null);
    if (readSourcePreference() === 'kartenpaket') return this.loadKartenpaket();
    try {
      const meta = await this.db.getMeta();
      const dataset = meta ? await this.db.getDataset() : undefined;
      if (!meta || !dataset) return this.show(null, null, null, 'empty');
      this.show(meta, dataset, 'import', 'ready');
    } catch (e) {
      this.error.set(describeStorageError(e));
      this.status.set('error');
    }
  }

  /** Switches to the shipped Kartenpaket map (remembered for the next visit). */
  useKartenpaket(): Promise<void> {
    writeSourcePreference('kartenpaket');
    return this.load();
  }

  /** Switches to the user's own import — or to the import screen if there is none yet. */
  useImport(): Promise<void> {
    writeSourcePreference('import');
    return this.load();
  }

  private async loadKartenpaket(): Promise<void> {
    try {
      const { meta, dataset } = await fetchKartenpaket();
      this.show(meta, dataset, 'kartenpaket', 'ready');
    } catch (e) {
      this.error.set(`Die Kartenpaket-Karte konnte nicht geladen werden${e instanceof Error ? `: ${e.message}` : '.'}`);
      this.status.set('error');
    }
  }

  private show(meta: AtlasMeta | null, dataset: AtlasDataset | null, source: AtlasSource | null, status: AtlasStatus): void {
    this.meta.set(meta);
    this.dataset.set(dataset);
    this.source.set(source);
    this.status.set(status);
  }
}

/** The shipped Kartenpaket map's data (also the dataset editor's starting point). */
export async function fetchKartenpaket(): Promise<{ meta: AtlasMeta; dataset: AtlasDataset }> {
  const [meta, dataset] = await Promise.all([
    fetchJson<AtlasMeta>(`${KARTENPAKET_PATH}/meta.json`),
    fetchJson<AtlasDataset>(`${KARTENPAKET_PATH}/dataset.json`),
  ]);
  return { meta, dataset };
}

/**
 * `no-cache` revalidates with the server on every load (a cheap 304 while unchanged): the server
 * caches /assets for a day, and a swapped dataset must not wait that long.
 */
async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-cache' });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

// The choice is a per-browser convenience; without storage the import mode is the default.
function readSourcePreference(): AtlasSource | null {
  try {
    const value = localStorage.getItem(SOURCE_KEY);
    return value === 'kartenpaket' || value === 'import' ? value : null;
  } catch {
    return null;
  }
}

function writeSourcePreference(source: AtlasSource): void {
  try {
    localStorage.setItem(SOURCE_KEY, source);
  } catch {
    // Private mode etc.: the choice just is not remembered.
  }
}

function describeStorageError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'InvalidStateError' || name === 'SecurityError' || typeof indexedDB === 'undefined') {
    return 'Dein Browser erlaubt dieser Seite keinen lokalen Speicher (IndexedDB). Im privaten Modus ist er oft gesperrt.';
  }
  return `Die gespeicherten Atlas-Daten konnten nicht gelesen werden${e instanceof Error ? `: ${e.message}` : '.'}`;
}
