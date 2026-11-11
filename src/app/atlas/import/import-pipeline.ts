import { AtlasDb, tileKey } from '../data/atlas-db';
import { AtlasMeta, TileLayerId, TileLayerInfo } from '../models/atlas.models';
import { importLitePackage, isLitePackage } from './lite-package';
import { AtlasImportError, MapImage, parseModule } from './module-parser';
import { collectFromFolder, collectFromZip, isZip, SourceFile, SourceFiles } from './source-files';
import { buildTilePyramid, countTiles, createEncoder, minZoomFor, TILE_SIZE } from './tiler';

export type ImportStep = 'read' | 'parse' | 'tiles' | 'store' | 'export';

export interface ImportProgress {
  step: ImportStep;
  /** 0…1 within the step. */
  fraction: number;
  /** Extra detail, e.g. which tile layer is being cut. */
  detail?: string;
}

export interface ImportResult {
  /** Non-fatal problems, e.g. an overlay the browser had no memory to decode. */
  warnings: string[];
}

const LAYER_LABELS: Record<TileLayerId, string> = {
  base: 'Grundkarte',
  terrainNames: 'Geländenamen',
  waterNames: 'Gewässernamen',
};

/**
 * Imports the user's atlas data into the database: a module folder, a module zip or a Lite package.
 * Runs in the import worker; kept free of worker plumbing so it reads top to bottom.
 */
export async function runImport(input: SourceFile[], db: AtlasDb, onProgress: (p: ImportProgress) => void): Promise<ImportResult> {
  onProgress({ step: 'read', fraction: 0 });
  const files = await readSources(input, (fraction) => onProgress({ step: 'read', fraction }));

  if (isLitePackage(files)) {
    await importLitePackage(files, db, (fraction) => onProgress({ step: 'store', fraction }));
    return { warnings: [] };
  }

  onProgress({ step: 'parse', fraction: 0 });
  const parsed = await parseModule(files);
  const { dataset } = parsed;
  if (!dataset.places.length || !Object.keys(dataset.connections).length) {
    throw new AtlasImportError('Die Orts- oder Wegedaten sind leer.');
  }

  // Only now, with everything validated, is the previous import replaced.
  await db.clear();
  await db.put('dataset', 'main', dataset);

  const minZoom = minZoomFor(dataset.map);
  const layers: Array<{ id: TileLayerId; images: MapImage[]; transparent: boolean }> = [
    { id: 'base', images: parsed.mapParts, transparent: false },
    ...(['terrainNames', 'waterNames'] as const)
      .filter((id) => parsed.overlays[id])
      .map((id) => ({ id, images: [parsed.overlays[id]!], transparent: true })),
  ];
  const total = countTiles(dataset.map, minZoom) * layers.length;
  let done = 0;

  const tileLayers: TileLayerInfo[] = [];
  const warnings: string[] = [];
  for (const layer of layers) {
    const encoder = await createEncoder(layer.transparent);
    const pending: Array<[string, Blob]> = [];
    const flush = async () => {
      if (pending.length) await db.putMany('tiles', pending.splice(0));
    };
    const layerStart = done;
    try {
      await buildTilePyramid(layer.images, {
        layer: layer.id,
        map: dataset.map,
        minZoom,
        encoder,
        skipEmpty: layer.transparent,
        onTile: async (z, x, y, blob) => {
          if (blob) pending.push([tileKey(layer.id, z, x, y), blob]);
          if (pending.length >= 32) await flush();
          onProgress({ step: 'tiles', fraction: ++done / total, detail: LAYER_LABELS[layer.id] });
        },
      });
      await flush();
      tileLayers.push({ id: layer.id, tileSize: TILE_SIZE, minZoom, mimeType: encoder.mimeType });
    } catch (e) {
      // The base map is essential; a label overlay is not worth failing the whole import for.
      if (layer.id === 'base') throw e;
      warnings.push(`${LAYER_LABELS[layer.id]} konnten nicht verarbeitet werden (${describe(e)}).`);
      done = layerStart + countTiles(dataset.map, minZoom);
    }
  }

  onProgress({ step: 'store', fraction: 1 });
  const meta: AtlasMeta = {
    formatVersion: 1,
    sourceVersion: dataset.sourceVersion,
    importedAt: new Date().toISOString(),
    map: dataset.map,
    tileLayers,
    placeCount: dataset.places.filter((p) => p.searchable).length,
  };
  await db.put('meta', 'status', meta);
  return { warnings };
}

async function readSources(input: SourceFile[], onProgress: (fraction: number) => void): Promise<SourceFiles> {
  const zips = input.filter(isZip);
  if (zips.length > 1) throw new AtlasImportError('Bitte nur eine ZIP-Datei auf einmal importieren.');
  if (zips.length === 1) return collectFromZip(zips[0].file, onProgress);
  const files = collectFromFolder(input);
  onProgress(1);
  if (!files.size) {
    throw new AtlasImportError('In der Auswahl wurden keine Atlas-Dateien gefunden. Wähle den Modulordner „dsa5-atlas“ oder das Modul-ZIP.');
  }
  return files;
}

export function describe(e: unknown): string {
  if (e instanceof AtlasImportError) return e.message;
  if (e instanceof DOMException && e.name === 'QuotaExceededError') {
    return 'Der Browser hat nicht genug Speicherplatz für die Kartendaten freigegeben.';
  }
  if (e instanceof Error) return e.message;
  return String(e);
}
