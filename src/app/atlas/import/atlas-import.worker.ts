/// <reference lib="webworker" />

import { AtlasDb } from '../data/atlas-db';
import { describe, runImport } from './import-pipeline';
import { ImportWorkerRequest, ImportWorkerResponse } from './import-messages';
import { buildLitePackage } from './lite-package';

// Unzipping, decoding 8192² images and encoding ~2000 tiles would freeze the page for minutes,
// so all of it runs here. The worker writes straight into IndexedDB and reports progress only.
const reply = (message: ImportWorkerResponse) => postMessage(message);

addEventListener('message', async ({ data }: MessageEvent<ImportWorkerRequest>) => {
  const db = new AtlasDb();
  try {
    if (data.type === 'import') {
      const result = await runImport(data.files, db, (progress) => reply({ type: 'progress', progress }));
      reply({ type: 'imported', result });
    } else {
      const blob = await buildLitePackage(db, (fraction) => reply({ type: 'progress', progress: { step: 'export', fraction } }));
      reply({ type: 'exported', blob });
    }
  } catch (e) {
    reply({ type: 'error', message: describe(e) });
  } finally {
    db.close();
  }
});
