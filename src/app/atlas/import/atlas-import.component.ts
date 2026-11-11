import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { AtlasStateService } from '../atlas-state.service';
import { AtlasImportService } from './atlas-import.service';
import { filesFromDrop, filesFromInput } from './dropped-files';
import { ImportStep } from './import-pipeline';

const STEP_LABELS: Record<ImportStep, string> = {
  read: 'Dateien werden gelesen',
  parse: 'Orts- und Wegedaten werden ausgewertet',
  tiles: 'Kartenkacheln werden erzeugt',
  store: 'Daten werden gespeichert',
  export: 'Lite-Paket wird gepackt',
};

/** The import screen shown while no atlas data is stored. */
@Component({
  selector: 'app-atlas-import',
  imports: [ButtonModule, MessageModule, ProgressBarModule],
  templateUrl: './atlas-import.component.html',
  styleUrl: './atlas-import.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class AtlasImportComponent {
  protected readonly importer = inject(AtlasImportService);
  private readonly state = inject(AtlasStateService);

  private readonly folderInput = viewChild.required<ElementRef<HTMLInputElement>>('folderInput');
  private readonly zipInput = viewChild.required<ElementRef<HTMLInputElement>>('zipInput');

  protected readonly dragging = signal(false);

  protected readonly stepLabel = computed(() => {
    const progress = this.importer.progress();
    if (!progress) return 'Import wird vorbereitet';
    return progress.detail ? `${STEP_LABELS[progress.step]} (${progress.detail})` : STEP_LABELS[progress.step];
  });
  protected readonly percent = computed(() => Math.round((this.importer.progress()?.fraction ?? 0) * 100));

  protected useKartenpaket(): void {
    void this.state.useKartenpaket();
  }

  protected chooseFolder(): void {
    this.folderInput().nativeElement.click();
  }

  protected chooseZip(): void {
    this.zipInput().nativeElement.click();
  }

  protected onInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    void this.importer.importFiles(filesFromInput(input.files));
    input.value = ''; // picking the same folder again must fire `change` again
  }

  protected onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.importer.job()) this.dragging.set(true);
  }

  protected async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.dragging.set(false);
    if (this.importer.job() || !event.dataTransfer) return;
    await this.importer.importFiles(await filesFromDrop(event.dataTransfer));
  }
}
