import { isZipPath, relativeModulePath, SourceFile } from './source-files';

/**
 * Files from a drop, including whole folders (walked via the entries API). Files the planner does
 * not need are skipped before they are even opened — the module is mostly audio.
 */
export async function filesFromDrop(transfer: DataTransfer): Promise<SourceFile[]> {
  const entries = [...transfer.items].map((item) => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return [...transfer.files].map((file) => ({ path: file.name, file }));

  const result: SourceFile[] = [];
  const visit = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isDirectory) {
      for (const child of await readAll(entry as FileSystemDirectoryEntry)) await visit(child);
      return;
    }
    const path = entry.fullPath.replace(/^\//, '');
    if (!relativeModulePath(path) && !isZipPath(path)) return;
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    result.push({ path, file });
  };
  for (const entry of entries) await visit(entry);
  return result;
}

/** Files from `<input type="file" webkitdirectory>` (paths in webkitRelativePath) or a plain file input. */
export function filesFromInput(list: FileList | null): SourceFile[] {
  return [...(list ?? [])].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
}

/** readEntries returns at most 100 entries per call; it has to be called until it returns none. */
async function readAll(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return all;
    all.push(...batch);
  }
}
