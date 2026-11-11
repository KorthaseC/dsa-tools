import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AtlasEditorStore, UNDO_WINDOW } from './atlas-editor.store';

/** Lines shown until the whole log is asked for. */
const SHORT_LIST = 10;

/**
 * The changes, newest first, with who made them; the latest few can be taken back. The whole log
 * is shown on request.
 */
@Component({
  selector: 'app-editor-log-panel',
  imports: [ButtonModule],
  template: `
    <h2 class="section-label mb-2">Protokoll</h2>
    @if (entries().length) {
      <p class="editor-note">Rückgängig geht nur bei den letzten {{ undoWindow }} Änderungen. Ältere bitte einfach von Hand neu korrigieren.</p>
      <ul class="editor-list">
        @for (entry of entries(); track entry.seq) {
          <li
            class="editor-log"
            [class.editor-log--reverted]="entry.reverted"
            [class.editor-log--conflict]="!!entry.conflict"
            [class.editor-log--pending]="entry.pending"
          >
            <div>
              <span class="editor-log__meta">
                @if (entry.pending) {
                  wird gespeichert … · {{ entry.logged.author }}
                } @else {
                  #{{ entry.seq }} · {{ entry.logged.author }} · {{ time(entry.logged.at) }}
                }
              </span>
              <span class="editor-log__text">{{ entry.text }}</span>
              @if (entry.conflict) {
                <span class="editor-log__conflict">Nicht ausgeführt: {{ entry.conflict }}</span>
              }
            </div>
            @if (store.undoable().has(entry.seq)) {
              <button pButton type="button" size="small" text iconOnly aria-label="Rückgängig" title="Rückgängig" (click)="store.undo(entry.seq)">
                <i class="pi pi-undo"></i>
              </button>
            }
          </li>
        }
      </ul>
      @if (total() > shortList) {
        <button pButton type="button" size="small" text (click)="showAll.set(!showAll())">
          {{ showAll() ? 'Nur die letzten ' + shortList + ' zeigen' : 'Alle ' + total() + ' Einträge zeigen' }}
        </button>
      }
    } @else {
      <p class="editor-note">Noch keine Änderungen.</p>
    }
  `,
  styleUrl: './editor-panel.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class EditorLogPanelComponent {
  protected readonly store = inject(AtlasEditorStore);
  protected readonly undoWindow = UNDO_WINDOW;
  protected readonly shortList = SHORT_LIST;
  protected readonly showAll = signal(false);
  protected readonly total = computed(() => this.store.entries().length);
  protected readonly entries = computed(() => (this.showAll() ? this.store.entries() : this.store.entries().slice(0, SHORT_LIST)));

  protected time(iso: string): string {
    return new Date(iso).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
  }
}
