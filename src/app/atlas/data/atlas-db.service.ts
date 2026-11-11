import { Injectable } from '@angular/core';
import { ATLAS_DB_NAME, AtlasDb } from './atlas-db';

/** The app-wide handle on the user's imported atlas data. */
@Injectable({ providedIn: 'root' })
export class AtlasDbService extends AtlasDb {
  constructor() {
    super(ATLAS_DB_NAME);
  }
}
