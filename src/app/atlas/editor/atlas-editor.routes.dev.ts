import { Routes } from '@angular/router';

/** Dev build only (see atlas-editor.routes.ts). Not in APP_ROUTES, so never in the sitemap. */
export const ATLAS_EDITOR_ROUTES: Routes = [
  {
    path: 'atlas/editor',
    loadComponent: () => import('./atlas-editor.component').then((m) => m.AtlasEditorComponent),
    data: { title: 'atlasTitle', description: 'atlas', fullBleed: true, noindex: true },
  },
];
