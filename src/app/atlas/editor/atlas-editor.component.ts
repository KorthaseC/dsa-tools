import { afterNextRender, ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { InputTextModule } from 'primeng/inputtext';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { AtlasPlace, WayType } from '../models/atlas.models';
import { PlaceSearchComponent } from '../panels/place-search.component';
import { WAY_LABELS } from '../routing/travel-modes.const';
import { AtlasEditorStore, EditorMode } from './atlas-editor.store';
import { EditorChecksPanelComponent } from './editor-checks-panel.component';
import { EditorLogPanelComponent } from './editor-log-panel.component';
import { EditorMapComponent } from './editor-map.component';
import { EditorSelectionPanelComponent } from './editor-selection-panel.component';

/** Way types in the order the overview lists them; a river counts once. */
const WAY_ORDER: WayType[] = ['r', 'l', 's', 'f', 'm'];

/**
 * Editor for the Kartenpaket dataset — dev build only (see atlas-editor.routes.ts): the whole
 * network on the map, edits as a replayable change log, the network check, and the export of
 * dataset.json / meta.json in the shipped layout.
 */
@Component({
  selector: 'app-atlas-editor',
  imports: [
    FormsModule,
    ButtonModule,
    CheckboxModule,
    InputTextModule,
    ProgressSpinnerModule,
    PlaceSearchComponent,
    EditorMapComponent,
    EditorSelectionPanelComponent,
    EditorChecksPanelComponent,
    EditorLogPanelComponent,
  ],
  templateUrl: './atlas-editor.component.html',
  styleUrls: ['./atlas-editor.component.scss', '../panels/detail-card.scss'],
  providers: [AtlasEditorStore],
  host: {
    '(document:keydown.escape)': 'cancel()',
    '(document:keydown.enter)': 'finishDrawing($event)',
    '(document:keydown.backspace)': 'undoDrawPoint($event)',
    '(window:beforeunload)': 'warnUnsent($event)',
  },
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class AtlasEditorComponent {
  protected readonly store = inject(AtlasEditorStore);
  protected readonly wayOrder = WAY_ORDER;
  protected readonly wayLabels = { ...WAY_LABELS, f: 'Fluss' };
  protected readonly searchable = computed(() => this.store.dataset()?.places.filter((p) => p.searchable) ?? []);

  constructor() {
    afterNextRender(() => void this.store.load());
  }

  protected onSearch(place: AtlasPlace): void {
    this.setMode('select');
    this.store.select({ kind: 'node', id: place.id }, { focus: true });
  }

  protected setMode(mode: EditorMode): void {
    this.store.drawing.set(null);
    this.store.draft.set(null);
    if (mode === 'draw') return this.store.startDrawing({ kind: 'new' });
    this.store.mode.set(mode);
    if (mode === 'add') this.store.select(null);
  }

  /** Escape stops drawing or adding, else drops the selection. */
  protected cancel(): void {
    if (this.store.mode() !== 'select') this.setMode('select');
    else this.store.select(null);
  }

  /** Enter finishes the drawing; in a form field it keeps its usual meaning. */
  protected finishDrawing(event: Event): void {
    if (!this.store.drawing() || isTyping(event)) return;
    event.preventDefault();
    this.store.finishDrawing();
  }

  protected undoDrawPoint(event: Event): void {
    if (!this.store.drawing() || isTyping(event)) return;
    event.preventDefault();
    this.store.undoDrawPoint();
  }

  /** Changes not on the server yet would be lost with the page: the browser asks first. */
  protected warnUnsent(event: BeforeUnloadEvent): void {
    if (this.store.pending().length) event.preventDefault();
  }

  protected downloadDataset(): void {
    download('dataset.json', this.store.exportDataset());
  }

  protected downloadMeta(): void {
    download('meta.json', this.store.exportMeta());
  }
}

function isTyping(event: Event): boolean {
  const target = event.target as HTMLElement | null;
  return !!target?.closest('input, textarea, select, [contenteditable]');
}

function download(name: string, text: string | null): void {
  if (!text) return;
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
