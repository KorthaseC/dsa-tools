import { AtlasDataset, AtlasMeta, TileLayerId } from '../models/atlas.models';

export const ATLAS_DB_NAME = 'dsa-tools-atlas';
const DB_VERSION = 1;

/**
 * Object stores:
 * - meta     'status' → AtlasMeta (small; tells whether an import exists)
 * - dataset  'main'   → AtlasDataset (places, graph, polylines)
 * - tiles    '<layer>/<z>/<x>/<y>' → Blob
 */
export type AtlasStore = 'meta' | 'dataset' | 'tiles';
const STORES: readonly AtlasStore[] = ['meta', 'dataset', 'tiles'];

export function tileKey(layer: TileLayerId, z: number, x: number, y: number): string {
  return `${layer}/${z}/${x}/${y}`;
}

/**
 * Thin promise wrapper around the atlas IndexedDB. Deliberately framework-free: the import worker
 * writes tiles straight into the database instead of shipping hundreds of blobs back to the page.
 */
export class AtlasDb {
  private connection: Promise<IDBDatabase> | null = null;

  constructor(private readonly name: string = ATLAS_DB_NAME) {}

  getMeta(): Promise<AtlasMeta | undefined> {
    return this.get('meta', 'status');
  }

  getDataset(): Promise<AtlasDataset | undefined> {
    return this.get('dataset', 'main');
  }

  getTile(layer: TileLayerId, z: number, x: number, y: number): Promise<Blob | undefined> {
    return this.get('tiles', tileKey(layer, z, x, y));
  }

  async get<T>(store: AtlasStore, key: string): Promise<T | undefined> {
    const db = await this.open();
    return request<T | undefined>(db.transaction(store).objectStore(store).get(key));
  }

  /** Every key/value pair of a store, read with one cursor. */
  async entries<T>(store: AtlasStore): Promise<Array<[string, T]>> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const result: Array<[string, T]> = [];
      const req = db.transaction(store).objectStore(store).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return resolve(result);
        result.push([cursor.key as string, cursor.value as T]);
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  /** Writes all entries in one transaction — one commit instead of one per tile. */
  async putMany(store: AtlasStore, entries: Iterable<[string, unknown]>): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(store, 'readwrite');
    const objectStore = tx.objectStore(store);
    for (const [key, value] of entries) objectStore.put(value, key);
    return complete(tx);
  }

  put(store: AtlasStore, key: string, value: unknown): Promise<void> {
    return this.putMany(store, [[key, value]]);
  }

  /** Empties every store, e.g. before a re-import. The database itself stays. */
  async clear(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(STORES as AtlasStore[], 'readwrite');
    for (const store of STORES) tx.objectStore(store).clear();
    return complete(tx);
  }

  close(): void {
    this.connection?.then((db) => db.close());
    this.connection = null;
  }

  /** Removes the whole database (used by specs to clean up). */
  async destroy(): Promise<void> {
    this.close();
    await request(indexedDB.deleteDatabase(this.name));
  }

  private open(): Promise<IDBDatabase> {
    this.connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.name, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const store of STORES) {
          if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
        }
      };
      req.onsuccess = () => {
        // Another tab upgrading (or deleting) the database must not be blocked by this connection.
        req.result.onversionchange = () => this.close();
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
    });
    // A failed open must be retryable instead of caching the rejection forever.
    this.connection.catch(() => (this.connection = null));
    return this.connection;
  }
}

function request<T>(req: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}
