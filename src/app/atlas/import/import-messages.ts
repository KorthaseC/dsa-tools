import { ImportProgress, ImportResult } from './import-pipeline';
import { SourceFile } from './source-files';

/** Page → import worker. */
export type ImportWorkerRequest = { type: 'import'; files: SourceFile[] } | { type: 'export' };

/** Import worker → page. */
export type ImportWorkerResponse =
  | { type: 'progress'; progress: ImportProgress }
  | { type: 'imported'; result: ImportResult }
  | { type: 'exported'; blob: Blob }
  | { type: 'error'; message: string };
