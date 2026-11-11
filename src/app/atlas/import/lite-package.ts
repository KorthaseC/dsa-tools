import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import { AtlasDb } from '../data/atlas-db';
import { AtlasDataset, AtlasMeta } from '../models/atlas.models';
import { AtlasImportError } from './module-parser';
import { LITE_MANIFEST, SourceFiles } from './source-files';

/**
 * The Lite package: what the planner keeps in IndexedDB, as a zip — the normalized dataset plus
 * the finished tile pyramid. Importing it on another device needs no image decoding at all, which
 * is what makes it usable on phones (tiling the original module needs ~500 MB of memory).
 *
 *   atlas-lite.json             manifest (format marker + AtlasMeta)
 *   dataset.json                AtlasDataset
 *   tiles/<layer>/<z>/<x>/<y>.<ext>
 */
export const LITE_FORMAT = 'dsa-tools-atlas-lite';

interface LiteManifest {
  format: typeof LITE_FORMAT;
  formatVersion: 1;
  meta: AtlasMeta;
}

const TILE_PATH = /^tiles\/([a-zA-Z]+)\/(-?\d+)\/(\d+)\/(\d+)\.\w+$/;

export function isLitePackage(files: SourceFiles): boolean {
  return files.has(LITE_MANIFEST);
}

export async function buildLitePackage(db: AtlasDb, onProgress?: (fraction: number) => void): Promise<Blob> {
  const meta = await db.getMeta();
  const dataset = await db.getDataset();
  if (!meta || !dataset) throw new AtlasImportError('Es sind keine Atlas-Daten gespeichert.');
  const tiles = await db.entries<Blob>('tiles');
  const extensionOf = new Map(meta.tileLayers.map((l) => [l.id as string, extensionFor(l.mimeType)]));

  const chunks: Uint8Array[] = [];
  const finished = new Promise<void>((resolve, reject) => {
    const zip = new Zip((err, data, final) => {
      if (err) return reject(err);
      chunks.push(data);
      if (final) resolve();
    });
    const encoder = new TextEncoder();
    const addJson = (name: string, value: unknown) => {
      const entry = new ZipDeflate(name, { level: 6 });
      zip.add(entry);
      entry.push(encoder.encode(JSON.stringify(value)), true);
    };
    const manifest: LiteManifest = { format: LITE_FORMAT, formatVersion: 1, meta };
    addJson(LITE_MANIFEST, manifest);
    addJson('dataset.json', dataset);

    (async () => {
      for (let i = 0; i < tiles.length; i++) {
        const [key, blob] = tiles[i];
        // Tiles are WebP/JPEG/PNG already — stored, not deflated again.
        const entry = new ZipPassThrough(`tiles/${key}.${extensionOf.get(key.split('/')[0]) ?? 'bin'}`);
        zip.add(entry);
        entry.push(new Uint8Array(await blob.arrayBuffer()), true);
        onProgress?.((i + 1) / tiles.length);
      }
      zip.end();
    })().catch(reject);
  });
  await finished;
  return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}

/** Writes a Lite package into the database. Meta is written last: a broken import never looks complete. */
export async function importLitePackage(files: SourceFiles, db: AtlasDb, onProgress?: (fraction: number) => void): Promise<AtlasMeta> {
  let manifest: LiteManifest;
  let dataset: AtlasDataset;
  try {
    manifest = JSON.parse(await files.get(LITE_MANIFEST)!.text()) as LiteManifest;
    dataset = JSON.parse((await files.get('dataset.json')?.text()) ?? 'null') as AtlasDataset;
  } catch {
    throw new AtlasImportError('Das Lite-Paket ist beschädigt.');
  }
  if (manifest.format !== LITE_FORMAT || manifest.formatVersion !== 1 || dataset?.formatVersion !== 1) {
    throw new AtlasImportError('Das Lite-Paket stammt aus einer unbekannten Version.');
  }

  const tiles: Array<[string, Blob]> = [];
  for (const [path, blob] of files) {
    const match = TILE_PATH.exec(path);
    const layer = match && manifest.meta.tileLayers.find((l) => l.id === match[1]);
    if (layer) tiles.push([`${match[1]}/${match[2]}/${match[3]}/${match[4]}`, blob.slice(0, blob.size, layer.mimeType)]);
  }
  if (!tiles.length) throw new AtlasImportError('Das Lite-Paket enthält keine Kartenkacheln.');

  await db.clear();
  await db.put('dataset', 'main', dataset);
  const batch = 64;
  for (let i = 0; i < tiles.length; i += batch) {
    await db.putMany('tiles', tiles.slice(i, i + batch));
    onProgress?.(Math.min(1, (i + batch) / tiles.length));
  }
  const meta: AtlasMeta = { ...manifest.meta, importedAt: new Date().toISOString() };
  await db.put('meta', 'status', meta);
  return meta;
}

function extensionFor(mimeType: string): string {
  return mimeType === 'image/png' ? 'png' : mimeType === 'image/jpeg' ? 'jpg' : 'webp';
}
