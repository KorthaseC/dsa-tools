import { inject, Injectable, signal } from '@angular/core';
import { AtlasStateService } from '../atlas-state.service';
import { AtlasDbService } from '../data/atlas-db.service';
import { ImportProgress } from './import-pipeline';
import { ImportWorkerRequest, ImportWorkerResponse } from './import-messages';
import { SourceFile } from './source-files';

export type AtlasJob = 'import' | 'export';

/** Runs imports and Lite exports in a worker and exposes their progress to the UI. */
@Injectable({ providedIn: 'root' })
export class AtlasImportService {
  private readonly db = inject(AtlasDbService);
  private readonly state = inject(AtlasStateService);

  readonly job = signal<AtlasJob | null>(null);
  readonly progress = signal<ImportProgress | null>(null);
  readonly error = signal<string | null>(null);
  readonly warnings = signal<string[]>([]);

  async importFiles(files: SourceFile[]): Promise<void> {
    if (this.job() || !files.length) return;
    this.start('import');
    try {
      const response = await this.run({ type: 'import', files });
      if (response.type === 'imported') this.warnings.set(response.result.warnings);
      // ~40 MB the browser would otherwise be free to evict under storage pressure.
      await navigator.storage?.persist?.().catch(() => false);
      await this.state.useImport();
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.finish();
    }
  }

  async exportLite(): Promise<void> {
    if (this.job()) return;
    this.start('export');
    try {
      const response = await this.run({ type: 'export' });
      if (response.type === 'exported') {
        const version = this.state.meta()?.sourceVersion ?? '';
        download(response.blob, `aventurien-atlas-lite${version ? '-' + version : ''}.zip`);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : String(e));
    } finally {
      this.finish();
    }
  }

  async deleteData(): Promise<void> {
    if (this.job()) return;
    await this.db.clear();
    this.warnings.set([]);
    await this.state.load();
  }

  private start(job: AtlasJob): void {
    this.job.set(job);
    this.error.set(null);
    this.warnings.set([]);
    this.progress.set(null);
  }

  private finish(): void {
    this.job.set(null);
    this.progress.set(null);
  }

  /** One worker per job: terminating it afterwards is the only sure way to free the decoded images. */
  private run(request: ImportWorkerRequest): Promise<ImportWorkerResponse> {
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL('./atlas-import.worker', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<ImportWorkerResponse>) => {
        if (data.type === 'progress') {
          this.progress.set(data.progress);
          return;
        }
        worker.terminate();
        if (data.type === 'error') reject(new Error(data.message));
        else resolve(data);
      };
      worker.onerror = (event) => {
        worker.terminate();
        reject(new Error(event.message || 'Der Import wurde unerwartet abgebrochen – vermutlich reichte der Arbeitsspeicher nicht.'));
      };
      worker.postMessage(request);
    });
  }
}

function download(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // Give the browser a moment to start the download before the URL dies.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
