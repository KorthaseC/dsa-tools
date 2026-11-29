import { ChangeDetectionStrategy, Component, WritableSignal, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { zipSync } from 'fflate';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { SelectButtonModule } from 'primeng/selectbutton';
import { FoundryBridgeService } from '../shared/foundry-bridge.service';

import { INJURY_STAGES } from './token-damage';
import { downloadBlob, encodeImage, recordAnimation, renderStill, webmType, type ImageFormat, type TokenFile } from './token-export';
import type { TokenScene } from './token-model';

/**
 * The "save" step of the token generator: renders the scene as a file and offers it for download
 * or, inside the Foundry webviewer module, hands it to Foundry.
 */
@Component({
  selector: 'app-token-export',
  imports: [FormsModule, ButtonModule, InputTextModule, SelectButtonModule],
  templateUrl: './token-export.component.html',
  styleUrl: './token-export.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TokenExportComponent {
  /** The scene as it is right now. Only read at the moment something is exported. */
  public readonly scene = input.required<TokenScene>();
  /** Suggested file name without extension. */
  public readonly name = input('token');
  /** The user wants to start over with another picture. */
  public readonly changePicture = output<void>();

  /** Set when the page runs inside the Foundry webviewer module; enables "save to Foundry". */
  public readonly foundry = inject(FoundryBridgeService);
  /** Only where the browser can record WebM with transparency. */
  public readonly canRecord = !!webmType();
  public readonly formatOptions = [
    { label: 'PNG', value: 'png', hint: 'Verlustfrei, wird überall angenommen' },
    { label: 'WebP', value: 'webp', hint: 'Deutlich kleinere Datei, von Foundry empfohlen' },
  ];

  public readonly format = signal<ImageFormat>('png');
  public readonly fileName = linkedSignal(() => this.name());
  public readonly editingName = signal(false);
  /** The last generated token; download and "save to Foundry" use exactly this image. */
  public readonly generated = signal<{ canvas: HTMLCanvasElement; url: string; format: ImageFormat } | null>(null);
  public readonly exporting = signal(false);
  public readonly foundrySaving = signal(false);
  /** Outcome of the last "save to Foundry". */
  public readonly foundryStatus = signal<{ kind: 'success' | 'error'; text: string } | null>(null);

  /** Renders the token at export resolution and keeps it for download and Foundry. */
  public generate(): void {
    const canvas = renderStill(this.scene());
    const url = canvas.toDataURL(`image/${this.format()}`);
    // Browsers without WebP encoding silently return a PNG.
    this.generated.set({ canvas, url, format: url.startsWith('data:image/webp') ? 'webp' : 'png' });
    this.editingName.set(false);
    this.foundryStatus.set(null);
  }

  public confirmName(): void {
    this.fileName.update((name) => name.trim() || 'token');
    this.editingName.set(false);
  }

  /** Downloads all six injury stages as `name_0` … `name_5` in one ZIP. */
  public async downloadStages(): Promise<void> {
    await this.whileBusy(this.exporting, async () => {
      const entries = await Promise.all(
        (await this.stageFiles()).map(async ({ blob, fileName }) => [fileName, new Uint8Array(await blob.arrayBuffer())] as const)
      );
      // Images are compressed already, so the ZIP only stores them.
      downloadBlob(new Blob([zipSync(Object.fromEntries(entries), { level: 0 })], { type: 'application/zip' }), `${this.fileName()}_stufen.zip`);
    });
  }

  /** Records one loop of the particle animation as a WebM video and downloads it. */
  public async downloadAnimation(): Promise<void> {
    await this.whileBusy(this.exporting, async () => downloadBlob(await recordAnimation(this.scene()), `${this.fileName()}.webm`));
  }

  /** Hands all six injury stages to Foundry in one go. */
  public async saveStagesToFoundry(): Promise<void> {
    await this.saveToFoundryWith(() => this.stageFiles());
  }

  /**
   * Hands the generated token to Foundry in both formats. In Foundry's file browser the GM picks
   * the folder and whether PNG, WebP or both are stored; the generated format comes first.
   */
  public async saveToFoundry(): Promise<void> {
    const generated = this.generated();
    if (!generated) {
      return;
    }
    await this.saveToFoundryWith(async () => {
      const formats: ImageFormat[] = generated.format === 'webp' ? ['webp', 'png'] : ['png', 'webp'];
      const variants = await Promise.all(formats.map((format) => encodeImage(generated.canvas, this.fileName(), format)));
      // Without WebP encoding both come out as PNG; then only one is offered.
      return variants.filter((variant, index) => variants.findIndex((other) => other.fileName === variant.fileName) === index);
    });
  }

  /** One file per injury stage in the selected format. */
  private stageFiles(): Promise<TokenFile[]> {
    const scene = this.scene();
    return Promise.all(
      INJURY_STAGES.map((_, injury) => encodeImage(renderStill({ ...scene, style: { ...scene.style, injury } }), `${this.fileName()}_${injury}`, this.format()))
    );
  }

  private async saveToFoundryWith(files: () => Promise<TokenFile[]>): Promise<void> {
    await this.whileBusy(this.foundrySaving, async () => {
      this.foundryStatus.set(null);
      const result = await this.foundry.saveFile(await files());
      if (result.status === 'saved') {
        this.foundryStatus.set({ kind: 'success', text: `In Foundry gespeichert: ${result.paths.join(', ')}` });
      } else if (result.status === 'error') {
        this.foundryStatus.set({ kind: 'error', text: result.message });
      }
    });
  }

  /** Runs one export at a time and shows it as busy meanwhile. */
  private async whileBusy(busy: WritableSignal<boolean>, work: () => Promise<void>): Promise<void> {
    if (busy()) {
      return;
    }
    this.confirmName();
    busy.set(true);
    try {
      await work();
    } finally {
      busy.set(false);
    }
  }
}
