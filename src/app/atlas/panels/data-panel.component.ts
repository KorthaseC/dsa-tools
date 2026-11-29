import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ConfirmationService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { ConfirmPopupModule } from 'primeng/confirmpopup';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { AtlasStateService } from '../atlas-state.service';
import { AtlasImportService } from '../import/atlas-import.service';

/** Info about the loaded map: the Kartenpaket map, or the stored import with Lite export and removal. */
@Component({
  selector: 'app-data-panel',
  imports: [ButtonModule, ConfirmPopupModule, MessageModule, ProgressBarModule],
  template: `
    <h2 class="section-label mb-2">Datenpaket</h2>
    @if (atlas.source() === 'kartenpaket') {
      @if (atlas.meta(); as meta) {
        <p class="data-panel__info">
          {{ meta.sourceVersion }} · {{ meta.placeCount.toLocaleString('de-DE') }} Orte · automatisch aus der Karte abgeleitet
        </p>
      }
      <button pButton type="button" severity="secondary" size="small" (click)="atlas.useImport()"><i class="pi pi-folder-open"></i> Zum eigenen Import wechseln</button>
      <p class="data-panel__note">
        Mit deinem importierten Modul „DSA 5 Atlas“ nutzt der Planer die Karte von Steffen Brand und das vollständige Wegenetz.
      </p>
    } @else {
      @if (atlas.meta(); as meta) {
        <p class="data-panel__info">
          Modul „DSA 5 Atlas“ {{ meta.sourceVersion }} · {{ meta.placeCount.toLocaleString('de-DE') }} Orte · importiert am
          {{ importedAt() }}
        </p>
      }
      @for (warning of importer.warnings(); track warning) {
        <p-message severity="warn" class="block mb-2">{{ warning }}</p-message>
      }
      @if (importer.job() === 'export') {
        <p-progress-bar [value]="exportPercent()" [showValue]="true" class="block mb-2" />
      }
      @if (importer.error(); as error) {
        <p-message severity="error" class="block mb-2">{{ error }}</p-message>
      }
      <div class="flex flex-column align-items-start gap-2">
        <button pButton type="button" severity="secondary" size="small" [disabled]="importer.job() === 'export'" (click)="importer.exportLite()">
          <i [class]="importer.job() === 'export' ? 'pi pi-spin pi-spinner' : 'pi pi-download'"></i> Optimiertes Datenpaket (.zip) exportieren
        </button>
        <button pButton type="button" severity="secondary" text size="small" (click)="atlas.useKartenpaket()"><i class="pi pi-map"></i> Kartenpaket-Karte nutzen</button>
        <button pButton type="button" severity="danger" text size="small" (click)="confirmDelete($event)"><i class="pi pi-trash"></i> Daten entfernen</button>
      </div>
      <p class="data-panel__note">
        Das Lite-Paket enthält nur Karte und Daten in aufbereiteter Form und lässt sich auf anderen Geräten (auch Tablets) ohne Wartezeit importieren.
        Es bleibt Material von Ulisses Spiele – nur für deine eigenen Geräte.
      </p>
      <p-confirmpopup />
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .data-panel__info,
    .data-panel__note {
      margin: 0 0 0.75rem;
      font-size: 0.875rem;
      color: #6a5030;
      line-height: 1.5;
    }
    .data-panel__note {
      margin: 0.75rem 0 0;
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class DataPanelComponent {
  protected readonly atlas = inject(AtlasStateService);
  protected readonly importer = inject(AtlasImportService);
  private readonly confirmation = inject(ConfirmationService);

  protected readonly importedAt = computed(() => {
    const iso = this.atlas.meta()?.importedAt;
    return iso ? new Date(iso).toLocaleDateString('de-DE') : '';
  });
  protected readonly exportPercent = computed(() => Math.round((this.importer.progress()?.fraction ?? 0) * 100));

  protected confirmDelete(event: Event): void {
    this.confirmation.confirm({
      target: event.currentTarget as EventTarget,
      message: 'Karte und Ortsdaten aus diesem Browser entfernen? Du kannst sie jederzeit neu importieren.',
      icon: 'pi pi-exclamation-triangle',
      acceptLabel: 'Entfernen',
      rejectLabel: 'Abbrechen',
      accept: () => void this.importer.deleteData(),
    });
  }
}
