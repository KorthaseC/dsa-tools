import { Unzip, UnzipInflate } from 'fflate';

/** A user-supplied file with its path inside the picked folder (or the zip). */
export interface SourceFile {
  path: string;
  file: Blob;
}

/** Imported files keyed by their path relative to the module (or Lite package) root. */
export type SourceFiles = Map<string, Blob>;

/** Manifest file name that identifies a Lite package. */
export const LITE_MANIFEST = 'atlas-lite.json';

/**
 * The only module files the planner needs (~25 MB of ~160 MB). Everything else — audio,
 * low-res maps, journal images, Foundry templates and scenes — is never even decompressed.
 */
const MODULE_FILES: readonly RegExp[] = [
  /^module\.json$/,
  /^lang\/de\.json$/,
  /^modules\/data\/(nodes|crossings|edges|regions|eras)\.json$/,
  /^modules\/data\/eras\/[^/]+\.json$/,
  /^modules\/data\/geojson\/[^/]+\.geojson\.gz$/,
  /^icons\/maps\/aventurien_steffenbrand_part_\d+\.webp$/,
  /^icons\/maps\/(gelaendenamen|wassernamen)\.webp$/,
];

const LITE_FILES: readonly RegExp[] = [/^atlas-lite\.json$/, /^dataset\.json$/, /^tiles\/[a-zA-Z]+\/-?\d+\/\d+\/\d+\.\w+$/];

const WANTED = [...MODULE_FILES, ...LITE_FILES];

/**
 * Maps a path from the user's folder or zip to its path relative to the module root, or null when
 * the file is not needed. Whatever the folder was called ("dsa5-atlas", "dsa5-atlas-8.1.1", none
 * at all), the relative part is what identifies a file.
 */
export function relativeModulePath(path: string): string | null {
  const segments = path.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  for (let i = 0; i < segments.length; i++) {
    const rel = segments.slice(i).join('/');
    if (WANTED.some((re) => re.test(rel))) return rel;
  }
  return null;
}

/** Collects the needed files from a folder selection (paths as reported by the browser). */
export function collectFromFolder(files: SourceFile[]): SourceFiles {
  const result: SourceFiles = new Map();
  for (const { path, file } of files) {
    const rel = relativeModulePath(path);
    if (rel) result.set(rel, file);
  }
  return result;
}

export function isZipPath(path: string): boolean {
  return /\.zip$/i.test(path);
}

export function isZip(file: SourceFile): boolean {
  return isZipPath(file.path);
}

/**
 * Streams a zip and inflates only the needed entries, so the module's 113 MB of audio cost one pass
 * over the bytes and no memory. `onProgress` reports the fraction of the archive read.
 */
export async function collectFromZip(zip: Blob, onProgress?: (fraction: number) => void): Promise<SourceFiles> {
  const result: SourceFiles = new Map();
  const pending: Array<Promise<void>> = [];

  const unzip = new Unzip((entry) => {
    const rel = relativeModulePath(entry.name);
    if (!rel) return; // never started → fflate skips the entry without inflating it
    const chunks: Uint8Array[] = [];
    pending.push(
      new Promise<void>((resolve, reject) => {
        entry.ondata = (err, data, final) => {
          if (err) return reject(err);
          chunks.push(data);
          if (final) {
            result.set(rel, new Blob(chunks as BlobPart[]));
            resolve();
          }
        };
      })
    );
    entry.start();
  });
  unzip.register(UnzipInflate);

  const reader = zip.stream().getReader();
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    unzip.push(value);
    read += value.length;
    onProgress?.(read / zip.size);
  }
  unzip.push(new Uint8Array(0), true);
  await Promise.all(pending);
  return result;
}
