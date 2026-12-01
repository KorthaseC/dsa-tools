import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  NgZone,
  OnDestroy,
  PLATFORM_ID,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { NgTemplateOutlet, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { ButtonModule } from 'primeng/button';
import { FileUpload, FileUploadModule } from 'primeng/fileupload';
import { MessageModule } from 'primeng/message';
import { ProgressBarModule } from 'primeng/progressbar';
import { SelectModule } from 'primeng/select';
import { SelectButtonModule } from 'primeng/selectbutton';
import { ToggleSwitchModule } from 'primeng/toggleswitch';
import { PageIntroComponent } from '../shared/page-intro/page-intro.component';

import { toggleBloodSpot } from './token-blood';
import { TokenBrush, type BrushTip } from './token-brush';
import { TokenCutoutService } from './token-cutout.service';
import { INJURY_STAGES, toggleBreak, type RingBreak } from './token-damage';
import { encodeImage, renderStill } from './token-export';
import { TokenExportComponent } from './token-export.component';
import { FRAMINGS, coverHole, frameFigure, rescaleLayout, zoomLayout } from './token-framing';
import { TokenHistory, type HistoryStep } from './token-history';
import { analyzeFigure, cleanMask, resizeMask, type Mask } from './token-mask';
import {
  DEFAULT_TOKEN_STYLE,
  TOKEN_EXPORT_SIZE,
  TOKEN_SIZE,
  WORK_SIZE,
  coinGeometry,
  createCanvas,
  maskFromAlpha,
  maskToCanvas,
  type TokenLayout,
  type TokenScene,
  type TokenSource,
  type TokenStyle,
} from './token-model';
import { PARTICLE_LOOP, PARTICLE_THEMES, PLACEMENT_LABELS, type ParticleLayer, type ParticleThemeId } from './token-particles';
import { renderToken } from './token-renderer';

/** The tools of the editor. `help` is shown in the options bar while the tool is active. */
const TOOLS = [
  {
    id: 'view',
    label: 'Ansehen',
    key: 'H',
    icon: 'pi pi-search',
    help: 'Nur zum Anschauen: Mausrad oder zwei Finger zoomen, Ziehen verschiebt den Ausschnitt. Am Token ändert sich dabei nichts.',
  },
  {
    id: 'move',
    label: 'Bild platzieren',
    key: 'V',
    icon: 'pi pi-arrows-alt',
    help: 'Ziehe das Bild in der Münze an die richtige Stelle. Mausrad, zwei Finger oder der Regler ändern seine Größe.',
  },
  {
    id: 'mask',
    label: 'Pop-out-Maske',
    key: 'B',
    icon: 'pi pi-pencil',
    // Shown after the hint of the brush mode (`maskOptions`), which says what painting does.
    help: 'Male nur nach, wo die Automatik nicht passt.',
  },
  {
    id: 'break',
    label: 'Bruchstelle',
    key: 'R',
    icon: 'pi pi-bolt',
    help: 'Klicke auf den Ring: dort bricht er auf. Ein Klick auf eine Bruchstelle entfernt sie wieder.',
  },
  {
    id: 'blood',
    label: 'Blut',
    key: 'T',
    icon: 'pi pi-circle-fill',
    help: 'Klicke dorthin, wo Blut sein soll. Ein Klick auf einen Spritzer entfernt ihn wieder. Der Kreis zeigt, wie groß der Fleck wird.',
  },
  {
    id: 'particles',
    label: 'Partikel-Bereich',
    key: 'P',
    icon: 'pi pi-sparkles',
    help: 'Male an, wo Partikel entstehen sollen. Ohne Bereich entstehen sie an ihrer üblichen Stelle.',
  },
] as const;

type Tool = (typeof TOOLS)[number]['id'];
/** What the mask brush does: bring to the front, send behind the ring, or hand a place back to the automatic rule. */
type MaskMode = 'front' | 'back' | 'auto';
/** How the mask brush paints: with a hard or a soft edge, or as a paint bucket that fills an enclosed area. */
type MaskTip = BrushTip | 'fill';
/** Help of the mask tool while it fills, in place of the general one. About as long, so the bar keeps its height. */
const FILL_HELP = 'Füllen: Klicke in eine rundum angemalte Fläche.';

/** Mouse cursor over the canvas per tool. */
const CURSORS: Record<Tool, string> = { view: 'grab', move: 'move', mask: 'crosshair', break: 'crosshair', blood: 'crosshair', particles: 'crosshair' };

const LEVELS = ['Wenig', 'Mittel', 'Viel'].map((label, value) => ({ label, value }));
/** Size of the playing-field preview and the proposal thumbnails in canvas pixels (shown at half that). */
const PREVIEW_SIZE = 160;
const MAX_VIEW_ZOOM = 8;
/** Brush diameter in logical token units. The slider is logarithmic, so small sizes can be set finely. */
const BRUSH_SIZES = { min: 2, max: 300 };
/** The size slider of the picture covers a quarter to four times the size that fills the coin. */
const PICTURE_ZOOM_RANGE = 4;
/**
 * Longest edge a picture is kept at. A 48 MP phone photo would otherwise be drawn in full several
 * times per frame and take hundreds of MB; 4096² is also the largest canvas iOS allows.
 */
const PICTURE_MAX = 4096;
/** Elements the keyboard shortcuts leave alone: text fields and PrimeNG's selects, which search as you type. */
const TYPING_TARGETS = 'input:not([type=range]):not([type=checkbox]), textarea, [role=combobox], [role=listbox]';

@Component({
  selector: 'app-token-generator',
  imports: [
    PageIntroComponent,
    TokenExportComponent,
    NgTemplateOutlet,
    FormsModule,
    ButtonModule,
    FileUploadModule,
    MessageModule,
    ProgressBarModule,
    SelectModule,
    SelectButtonModule,
    ToggleSwitchModule,
  ],
  templateUrl: './token-generator.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './token-generator.component.scss',
  host: {
    '(document:keydown)': 'onKeyDown($event)',
    '(document:keyup)': 'onKeyUp($event)',
    '(window:resize)': 'fitView()',
    // The brush menu closes on a click beside it.
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
    // The key-up of a space bar held while the window loses focus never arrives.
    '(window:blur)': 'spaceDown = false',
  },
})
export class TokenGeneratorComponent implements AfterViewInit, OnDestroy {
  // Signal-based queries. The canvas lives behind an @if, so it only exists
  // after a render pass. Reading it as a signal lets an effect react to its
  // actual arrival instead of guessing when change detection has caught up.
  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('editorCanvas');
  private readonly previewRef = viewChild<ElementRef<HTMLCanvasElement>>('previewCanvas');
  private readonly stageRef = viewChild<ElementRef<HTMLElement>>('stage');
  private readonly cursorRef = viewChild<ElementRef<HTMLElement>>('brushCursor');
  private readonly fileUploadRef = viewChild<FileUpload>('fileUpload');

  public readonly cutoutService = inject(TokenCutoutService);
  private readonly ngZone = inject(NgZone);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly platformId = inject(PLATFORM_ID);

  // ── Options for the template ─────────────────────────────────────────────
  public readonly tools = TOOLS;
  public readonly canvasSize = TOKEN_EXPORT_SIZE;
  public readonly previewSize = PREVIEW_SIZE;
  public readonly brushSizes = BRUSH_SIZES;
  public readonly loopLength = PARTICLE_LOOP;
  public readonly levels = LEVELS;
  public readonly cursors = CURSORS;
  public readonly maskOptions: { label: string; value: MaskMode; hint: string }[] = [
    { label: 'Ragt heraus', value: 'front', hint: 'Angemaltes liegt vor dem Ring und kann aus der Münze herausragen.' },
    { label: 'Hinter dem Ring', value: 'back', hint: 'Angemaltes bleibt in der Münze und wird vom Ring verdeckt.' },
    { label: 'Automatik', value: 'auto', hint: 'Nimmt Gemaltes zurück: Dort entscheidet wieder die Automatik.' },
  ];
  public readonly strokeOptions = [
    { label: 'Malen', value: false },
    { label: 'Radieren', value: true },
  ];
  private readonly tipOptions: { label: string; value: MaskTip; disabled?: boolean }[] = [
    { label: 'Hart', value: 'hard' },
    { label: 'Weich', value: 'soft' },
    { label: 'Füllen', value: 'fill' },
  ];
  /** With »Automatik« there is nothing to fill: it only takes paint away. */
  private readonly tipOptionsWithoutFill = this.tipOptions.map((option) => ({ ...option, disabled: option.value === 'fill' }));
  public readonly injuryOptions = INJURY_STAGES.map((stage, value) => ({ label: `${value} · ${stage.label} (${stage.hint})`, value }));
  public readonly themeOptions = Object.entries(PARTICLE_THEMES).map(([value, theme]) => ({ label: theme.label, value: value as ParticleThemeId }));
  public readonly placementOptions = [{ label: 'Standard', value: null }, ...Object.entries(PLACEMENT_LABELS).map(([value, label]) => ({ label, value }))];

  // ── State ────────────────────────────────────────────────────────────────
  public imageLoaded = false;
  public style: TokenStyle = { ...DEFAULT_TOKEN_STYLE };
  public tool: Tool = 'view';
  /** Brush diameter in logical token units. */
  public brushSize = 44;
  public maskMode: MaskMode = 'front';
  public brushTip: MaskTip = 'hard';
  /**
   * The brush menu a right click opens at the mouse, placed in pixels of the editor column towards the side
   * with room; `at` is the logical point it was opened over, where a new size is shown.
   */
  public quickMenu: { left: number | null; right: number | null; top: number | null; bottom: number | null; at: [number, number] } | null = null;
  /** Short notice over the canvas, e.g. why a fill did nothing. */
  public canvasNotice: string | null = null;
  /** Particle brush: removes the painted area instead of adding to it. Alt does the same for a single stroke. */
  public brushErase = false;
  /** Limits strokes on the mask to the detected figure, so rough painting is enough. */
  public smartBrush = true;
  public showTint = true;
  public animate = false;
  /** Shown when the model did not find a subject. */
  public cutoutEmpty = false;
  /** Shown when the browser cannot open the chosen file as a picture (HEIC in Chrome, for example). */
  public uploadError = false;
  /** Thumbnails of the three automatic framings, available once the figure is known. */
  public proposals: { label: string; url: string }[] = [];
  private brush: TokenBrush | null = null;
  /** Zoom and position of the editor view (not of the picture inside the token). */
  public view = { scale: 1, x: 0, y: 0 };

  /** Suggested name of the exported files, taken from the picture. */
  public fileBaseName = 'token';

  private source: TokenSource | null = null;
  private coin: HTMLImageElement | null = null;
  /** From the click until the mask is in: preparing the picture already counts, so a double tap starts no second run. */
  private cutoutBusy = false;
  private layout: TokenLayout = { x: 0, y: 0, scale: 1 };
  // Incremented per loaded image, so a late cut-out result for an old image is ignored.
  private imageVersion = 0;
  /** Where the ring was broken in the frame drawn last; the break tool clicks on these. */
  private breaks: RingBreak[] = [];

  /** Undo history over everything: position, options and brush strokes alike. */
  private readonly history = new TokenHistory();
  private fileTimer?: ReturnType<typeof setTimeout>;

  // The canvas the listeners are currently bound to, and how to unbind them again.
  private attachedCanvas: HTMLCanvasElement | null = null;
  private detach: (() => void) | null = null;

  private readonly pointers = new Map<number, { x: number; y: number }>();
  private gesture: 'picture' | 'view' | 'paint' | 'click' | 'fill' | null = null;
  /** Where a right click started. Cleared once the mouse moves: then it drags the view instead of opening the brush menu. */
  private rightClick: { x: number; y: number } | null = null;
  private noticeTimer?: ReturnType<typeof setTimeout>;
  public spaceDown = false;
  private overCanvas = false;
  private drawScheduled = false;
  private refreshScheduled = false;
  /** Clock time at which the running animation was at second 0. */
  private playStart = 0;

  constructor() {
    // Binds and unbinds the canvas listeners as the element enters and leaves
    // the DOM. Runs after the view is rendered, so the element is guaranteed
    // to exist here — unlike a callback fired from an image load.
    effect(() => {
      const canvas = this.canvasRef()?.nativeElement ?? null;
      if (canvas === this.attachedCanvas) {
        return;
      }
      this.detach?.();
      this.attachedCanvas = canvas;
      this.detach = canvas ? this.attachCanvasListeners(canvas) : null;
      this.draw();
    });
  }

  ngAfterViewInit(): void {
    // `Image` does not exist during the build-time prerender — and there is no canvas to paint on
    // there either, so preloading is browser-only.
    if (!isPlatformBrowser(this.platformId)) return;
    const coin = new Image();
    coin.onload = () => {
      this.coin = coin;
      this.draw();
    };
    coin.src = 'assets/other/Coin.png';
  }

  ngOnDestroy(): void {
    this.detach?.();
    clearTimeout(this.fileTimer);
    clearTimeout(this.noticeTimer);
    this.animate = false;
  }

  // ── Template state ───────────────────────────────────────────────────────

  public get hasFigure(): boolean {
    return !!this.source?.mask;
  }

  public get isCutoutRunning(): boolean {
    return this.cutoutBusy;
  }

  /**
   * The help line of a tool. The mask's starts with what the chosen mode does (a tooltip would not show on a
   * touch screen) and ends with how to fill while the paint bucket is chosen.
   */
  public helpOf(entry: (typeof TOOLS)[number]): string {
    if (entry.id !== 'mask') {
      return entry.help;
    }
    const mode = this.maskOptions.find((option) => option.value === this.maskMode)!.hint;
    return `${mode} ${this.brushTip === 'fill' ? FILL_HELP : entry.help}`;
  }

  public get tipChoices(): { label: string; value: MaskTip; disabled?: boolean }[] {
    return this.maskMode === 'auto' ? this.tipOptionsWithoutFill : this.tipOptions;
  }

  /** Tools that work at the size of the brush; a right click opens the brush menu in them. */
  public get usesBrush(): boolean {
    return this.tool === 'mask' || this.tool === 'particles' || this.tool === 'blood';
  }

  /** What the mouse does beside the left button, shown next to the shortcuts. */
  public get mouseHint(): string {
    if (this.tool === 'move') {
      return 'Strg + Mausrad zoomt · rechte Maustaste zieht';
    }
    return this.usesBrush ? 'Rechtsklick: Pinsel · rechts ziehen verschiebt' : 'Mausrad zoomt · rechte Maustaste zieht';
  }

  public get canUndo(): boolean {
    return this.history.canUndo;
  }

  public get canRedo(): boolean {
    return this.history.canRedo;
  }

  /** Position of the logarithmic brush size slider, 0..100. */
  public get brushSlider(): number {
    return (Math.log(this.brushSize / BRUSH_SIZES.min) / Math.log(BRUSH_SIZES.max / BRUSH_SIZES.min)) * 100;
  }

  /** Size of the picture relative to the size that just fills the coin, in percent. */
  public get picturePercent(): number {
    return this.source ? Math.round((this.layout.scale / coverHole(this.source, this.style.room).scale) * 100) : 100;
  }

  /** Position of the logarithmic picture size slider, 0..100 (50 = fills the coin). */
  public get pictureSlider(): number {
    return 50 + (Math.log(this.picturePercent / 100) / Math.log(PICTURE_ZOOM_RANGE)) * 50;
  }

  /** Label above the progress bar while the background is being removed. */
  /**
   * Address of the settings page with the graphics acceleration switch, for browsers whose address is
   * known (Chrome and its relatives that accept chrome:// addresses, Edge); null elsewhere.
   */
  public get accelerationSettings(): string | null {
    const agent = navigator.userAgent;
    if (/\bEdg\//.test(agent)) {
      return 'edge://settings/system';
    }
    return /\b(Chrome|Chromium)\//.test(agent) && !/\b(OPR|Vivaldi)\//.test(agent) ? 'chrome://settings/system' : null;
  }

  public get cutoutProgressLabel(): string {
    switch (this.cutoutService.phase()) {
      case 'download':
        return `KI-Modell wird geladen (einmalig, ${this.cutoutService.downloadSizeLabel()}) … ${this.cutoutService.progress()} %`;
      case 'init':
        return 'KI-Modell wird vorbereitet …';
      default:
        // Without WebGPU the model runs on the CPU, which takes a while; without a hint it looks stuck.
        return this.cutoutService.device() === 'wasm' ? 'Figur wird erkannt … Ohne Grafikkarte kann das bis zu einer Minute dauern.' : 'Figur wird erkannt …';
    }
  }

  // ── Picture and figure ───────────────────────────────────────────────────

  // PrimeNG 22 widened FileSelectEvent.files to File[] | FileList; indexing works for both.
  public onFileSelected(event: { files: File[] | FileList }): void {
    const file = event.files[0];
    this.uploadError = false;
    if (!file || !file.type.startsWith('image/')) {
      return;
    }
    const image = new Image();
    // Image callbacks run outside Angular's zone; ngZone.run() makes the state change trigger CD.
    image.onload = () => {
      URL.revokeObjectURL(image.src);
      this.ngZone.run(() => this.usePicture(image, file));
    };
    image.onerror = () => {
      URL.revokeObjectURL(image.src);
      this.ngZone.run(() => (this.uploadError = true));
    };
    image.src = URL.createObjectURL(file);
  }

  private usePicture(image: HTMLImageElement, file: File): void {
    const scale = Math.min(1, PICTURE_MAX / Math.max(image.naturalWidth, image.naturalHeight));
    let picture: HTMLImageElement | HTMLCanvasElement = image;
    if (scale < 1) {
      picture = createCanvas(Math.round(image.naturalWidth * scale), Math.round(image.naturalHeight * scale));
      const ctx = picture.getContext('2d')!;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(image, 0, 0, picture.width, picture.height);
    }
    const width = picture instanceof HTMLImageElement ? picture.naturalWidth : picture.width;
    const height = picture instanceof HTMLImageElement ? picture.naturalHeight : picture.height;
    const fit = Math.min(1, WORK_SIZE / Math.max(width, height));
    this.imageVersion++;
    this.brush = new TokenBrush(Math.round(width * fit), Math.round(height * fit));
    this.source = { image: picture, width, height, mask: null, maskCanvas: null, figure: null, paint: this.brush };
    this.style = { ...DEFAULT_TOKEN_STYLE };
    this.layout = coverHole(this.source, this.style.room);
    this.fileBaseName = file.name.replace(/\.[^/.]+$/, '') + '_token';
    this.proposals = [];
    this.cutoutEmpty = false;
    this.tool = 'view';
    this.animate = false;
    this.imageLoaded = true;
    this.fitView();
    // A picture that already comes without background needs no model at all.
    const ownMask = maskFromAlpha(picture, this.brush.width, this.brush.height);
    if (ownMask) {
      this.useMask(ownMask);
    } else {
      // Whether the cut-out can use the graphics card is shown before anything is downloaded.
      this.cutoutService.checkBackend();
    }
    // The history starts with the picture as it is first shown.
    this.history.reset(this.snapshot());
    this.cdr.markForCheck();
    this.draw();
  }

  /** Removes the background locally and switches straight to the pop-out look. */
  public async removeBackground(): Promise<void> {
    const { source, brush } = this;
    if (!source || !brush || this.cutoutBusy) {
      return;
    }
    const version = this.imageVersion;
    this.cutoutBusy = true;
    try {
      // The picture goes to the model as it is drawn here and at the size of the mask: turned the way the
      // browser shows it, and small enough that the worker does not have to decode a full-size photo.
      // The model works at about this size anyway.
      const input = createCanvas(brush.width, brush.height);
      input.getContext('2d')!.drawImage(source.image, 0, 0, brush.width, brush.height);
      const mask = await this.cutoutService.removeBackground((await encodeImage(input, 'cutout', 'png')).blob);
      // A different image may have been loaded in the meantime.
      if (version === this.imageVersion) {
        this.useMask(resizeMask(mask, brush.width, brush.height));
      }
    } catch {
      // The service exposes the error message for the template.
    } finally {
      this.cutoutBusy = false;
    }
    this.cdr.markForCheck();
  }

  /** Takes over a raw subject mask: cleans it, reads the figure and offers the automatic framings. */
  private useMask(raw: Mask): void {
    const source = this.source!;
    const mask = cleanMask(raw);
    const figure = analyzeFigure(mask);
    this.cutoutEmpty = !figure;
    if (!figure) {
      return;
    }
    Object.assign(source, { mask, maskCanvas: maskToCanvas(mask), figure });
    this.proposals = FRAMINGS.map(({ label }, variant) => {
      const framing = frameFigure(source, variant);
      const style = { ...this.style, room: framing.room, popOut: framing.popOut };
      return { label, url: renderStill({ ...this.scene, layout: framing.layout, style }, PREVIEW_SIZE).toDataURL() };
    });
    this.applyProposal(1);
  }

  public applyProposal(variant: number): void {
    if (!this.source) {
      return;
    }
    const framing = frameFigure(this.source, variant);
    this.layout = framing.layout;
    this.style = { ...this.style, room: framing.room, popOut: framing.popOut };
    this.changed();
  }

  public changeImage(): void {
    // Only flips the state. Removing the canvas from the DOM makes the effect detach the listeners on its own.
    this.imageVersion++;
    this.imageLoaded = false;
    this.animate = false;
    this.source = null;
    this.brush = null;
  }

  public chooseFile(): void {
    this.fileUploadRef()?.choose();
  }

  // ── Options ──────────────────────────────────────────────────────────────

  /** Changes the room around the coin while keeping the picture aligned with it. */
  public setRoom(room: number): void {
    this.layout = rescaleLayout(this.layout, this.style.room, room);
    this.style = { ...this.style, room };
    this.changed();
  }

  /** Sets the size of the picture from its slider, around the middle of the token. */
  public setPictureSlider(position: number): void {
    const percent = 100 * PICTURE_ZOOM_RANGE ** ((position - 50) / 50);
    this.layout = zoomLayout(this.layout, TOKEN_SIZE / 2, TOKEN_SIZE / 2, percent / this.picturePercent);
    this.changed();
  }

  /** Puts the picture back so that it just fills the coin. */
  public fitPicture(): void {
    if (this.source) {
      this.layout = coverHole(this.source, this.style.room);
      this.changed();
    }
  }

  /** Sets how badly the ring shatters, from the slider (0..100, 0 = not at all). */
  public setShatter(percent: number): void {
    this.style = { ...this.style, shatter: percent / 100 };
    this.changed();
  }

  public clearBlood(): void {
    this.style = { ...this.style, blood: false, bloodSpots: [] };
    this.changed();
  }

  /** Gives ring damage a new shape. */
  public rerollDamage(): void {
    this.style = { ...this.style, seed: this.style.seed + 1 };
    this.changed();
  }

  public addParticles(): void {
    const used = new Set(this.style.particles.map((entry) => entry.theme));
    const theme = this.themeOptions.find((option) => !used.has(option.value))?.value ?? 'fire';
    // A random seed, so no two effects look alike.
    const added: ParticleLayer = { theme, amount: 1, placement: null, color: null, inside: false, seed: Math.floor(Math.random() * 100000) };
    this.style = { ...this.style, particles: [...this.style.particles, added] };
    this.changed();
  }

  public removeParticles(entry: ParticleLayer): void {
    this.style = { ...this.style, particles: this.style.particles.filter((other) => other !== entry) };
    this.changed();
  }

  public themeColor(entry: ParticleLayer): string {
    return entry.color ?? PARTICLE_THEMES[entry.theme].colors[0];
  }

  /** Starts the animation at the chosen moment; stopping it keeps the moment it was stopped at for the still token. */
  public toggleAnimation(): void {
    const now = performance.now() / 1000;
    if (this.animate) {
      this.style.moment = Math.round(((now - this.playStart) % PARTICLE_LOOP) * 20) / 20;
    } else {
      this.playStart = now - this.style.moment;
    }
    this.animate = !this.animate;
    this.changed();
  }

  // ── Tools ────────────────────────────────────────────────────────────────

  public setTool(tool: Tool): void {
    this.tool = tool;
    this.quickMenu = null;
    this.hideCursor();
    this.scheduleDraw();
  }

  /**
   * Sets the brush size from its slider (0..100) or directly, and shows the result: where the brush menu was
   * opened, otherwise in the middle of the canvas.
   */
  public setBrushSize(size: number, fromSlider = false): void {
    const wanted = fromSlider ? BRUSH_SIZES.min * (BRUSH_SIZES.max / BRUSH_SIZES.min) ** (size / 100) : size;
    this.brushSize = Math.max(BRUSH_SIZES.min, Math.min(BRUSH_SIZES.max, Math.round(wanted) || BRUSH_SIZES.min));
    this.showCursor(...(this.quickMenu?.at ?? [TOKEN_SIZE / 2, TOKEN_SIZE / 2]));
  }

  /** A click anywhere beside the brush menu closes it (a click on the canvas is handled in onPointerDown). */
  public onDocumentPointerDown(event: PointerEvent): void {
    if (this.quickMenu && !(event.target as Element | null)?.closest('.quick-menu')) {
      this.quickMenu = null;
    }
  }

  public undo(): void {
    this.applyStep(this.history.undo(this.snapshot()), () => this.brush?.undo());
  }

  public redo(): void {
    this.applyStep(this.history.redo(), () => this.brush?.redo());
  }

  /** Discards the brush corrections of the active tool; the automatic rule applies everywhere again. */
  public resetCorrections(): void {
    this.withBrushStep(() => this.brush?.clear(this.tool === 'particles' ? 'particles' : 'front'));
    this.scheduleDraw();
  }

  /** Zooms the editor view around its middle. */
  public zoomView(factor: number): void {
    const frame = this.stageRef()?.nativeElement.parentElement?.getBoundingClientRect();
    if (frame) {
      this.transform(false, frame.left + frame.width / 2, frame.top + frame.height / 2, 0, 0, factor);
    }
  }

  /** Resets zoom and position of the editor view. */
  public fitView(): void {
    this.view = { scale: 1, x: 0, y: 0 };
    this.applyView();
  }

  public onKeyDown(event: KeyboardEvent): void {
    // Escape closes the brush menu first, even from its number field, and leaves the tool as it is.
    if (event.key === 'Escape' && this.quickMenu) {
      this.quickMenu = null;
      event.preventDefault();
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!this.imageLoaded || target?.closest?.(TYPING_TARGETS)) {
      return;
    }
    const key = event.key.toLowerCase();
    const shortcut = TOOLS.find((entry) => entry.key.toLowerCase() === key);
    // Brackets come first: on a German keyboard they are typed with AltGr, which reports Ctrl + Alt. With
    // Cmd they mean "back" on a Mac, and Ctrl with plus or minus zooms the page; those stay with the browser.
    if (('[]'.includes(key) && !event.metaKey) || ('+-'.includes(key) && !event.ctrlKey && !event.metaKey)) {
      // In steps of a tenth, so small brushes change by single units.
      const step = Math.max(1, Math.round(this.brushSize * 0.1));
      this.setBrushSize(this.brushSize + ('[-'.includes(key) ? -step : step));
    } else if (event.ctrlKey || event.metaKey) {
      if (key === 'z' && !event.shiftKey) this.undo();
      else if (key === 'z' || key === 'y') this.redo();
      else return;
    } else if (shortcut) {
      this.setTool(shortcut.id);
    } else if (key === 'escape') {
      this.setTool('view');
    } else if (key === 'x' && this.tool === 'mask') {
      this.maskMode = this.maskMode === 'front' ? 'back' : 'front';
    } else if (event.code === 'Space' && this.overCanvas) {
      this.spaceDown = true;
    } else {
      return;
    }
    event.preventDefault();
  }

  public onKeyUp(event: KeyboardEvent): void {
    if (event.code === 'Space') {
      this.spaceDown = false;
    }
  }

  // ── History ──────────────────────────────────────────────────────────────

  /** Call after any change to position or options: redraws, and files the change for undo once it has settled. */
  public changed(): void {
    this.scheduleDraw();
    clearTimeout(this.fileTimer);
    this.fileTimer = setTimeout(() => {
      // A drag is filed as one step when it ends, not piece by piece.
      if (!this.gesture) {
        this.ngZone.run(() => {
          this.history.file(this.snapshot());
          this.cdr.markForCheck();
        });
      }
    }, 400);
  }

  private snapshot(): string {
    return JSON.stringify({ layout: this.layout, style: this.style });
  }

  /** Runs something that may add a step to the brush, and files that step in the history. */
  private withBrushStep<T>(action: () => T): T {
    const before = this.brush?.strokes;
    const result = action();
    if (this.brush && this.brush.strokes !== before) {
      this.history.fileOutside(this.snapshot());
    }
    return result;
  }

  /** Carries out what the history says: a brush stroke steps by itself, anything else is restored. */
  private applyStep(step: HistoryStep | null, stepBrush: () => void): void {
    if (!step) {
      return;
    }
    if ('outside' in step) {
      stepBrush();
    } else {
      const restored = JSON.parse(step.state) as { layout: TokenLayout; style: TokenStyle };
      this.layout = restored.layout;
      this.style = restored.style;
    }
    this.scheduleDraw();
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  /** The token as it is right now; also what the export component renders. */
  public get scene(): TokenScene {
    return { source: this.source, coin: this.coin, layout: this.layout, style: this.style };
  }

  private draw(): void {
    // No-op while the canvas is not mounted; the effect redraws once it is.
    const canvas = this.canvasRef()?.nativeElement;
    const preview = this.previewRef()?.nativeElement;
    if (!canvas || !preview) {
      return;
    }
    const time = this.animate ? performance.now() / 1000 - this.playStart : undefined;
    this.breaks = renderToken(canvas.getContext('2d')!, canvas.width, this.scene, {
      editor: true,
      tint: this.showTint && this.tool === 'mask',
      area: this.tool === 'particles',
      time,
    });
    renderToken(preview.getContext('2d')!, preview.width, this.scene, { time });
    if (this.animate) {
      this.scheduleDraw();
    }
  }

  /** Coalesces redraws to one per animation frame. For changes that belong in the history use `changed()`. */
  public scheduleDraw(): void {
    if (this.drawScheduled) {
      return;
    }
    this.drawScheduled = true;
    // Outside Angular's zone: otherwise every frame of a running animation would check the whole page.
    this.ngZone.runOutsideAngular(() =>
      requestAnimationFrame(() => {
        this.drawScheduled = false;
        this.draw();
      })
    );
  }

  // ── Pointer input (mouse, pen and touch alike) ───────────────────────────

  private attachCanvasListeners(canvas: HTMLCanvasElement): () => void {
    // The handlers mostly just redraw the canvas, so they stay outside Angular's zone
    // and report back with refresh() when template state changed.
    const controller = new AbortController();
    const listen = <K extends keyof HTMLElementEventMap>(type: K, handler: (event: HTMLElementEventMap[K]) => void): void =>
      canvas.addEventListener(type, handler, { signal: controller.signal, passive: false });
    this.ngZone.runOutsideAngular(() => {
      listen('pointerdown', (event) => this.onPointerDown(event));
      listen('pointermove', (event) => this.onPointerMove(event));
      listen('pointerup', (event) => this.onPointerUp(event));
      listen('pointercancel', (event) => this.onPointerUp(event));
      listen('pointerleave', () => this.hideCursor());
      listen('wheel', (event) => this.onWheel(event));
      // The right mouse button drags the view, so it must not open the menu.
      listen('contextmenu', (event) => event.preventDefault());
    });
    return () => controller.abort();
  }

  private onPointerDown(event: PointerEvent): void {
    // A click beside the open brush menu only closes it; a right click opens it again at the new place.
    if (this.quickMenu) {
      this.quickMenu = null;
      this.refresh();
      if (event.button !== 2) {
        return;
      }
    }
    this.attachedCanvas?.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.rightClick = null;
    if (this.pointers.size > 1) {
      // A second finger turns the gesture into a pinch; a stroke that had just begun is dropped.
      this.brush?.cancel();
      this.gesture = this.tool === 'move' ? 'picture' : 'view';
      this.scheduleDraw();
    } else if (this.tool === 'view' || this.spaceDown || event.button > 0) {
      // Looking around works with every tool: right or middle mouse button, or the space bar held down.
      // A right click that does not move opens the brush menu instead (onPointerUp).
      this.gesture = 'view';
      if (event.button === 2 && this.usesBrush) {
        this.rightClick = { x: event.clientX, y: event.clientY };
      }
    } else if (this.tool === 'move') {
      this.gesture = 'picture';
    } else if (this.tool === 'break' || this.tool === 'blood') {
      this.gesture = 'click';
    } else if (this.tool === 'mask' && this.brushTip === 'fill') {
      this.gesture = 'fill';
    } else if (this.brush) {
      this.gesture = 'paint';
      const onMask = this.tool === 'mask';
      const erase = (onMask ? this.maskMode === 'auto' : this.brushErase) !== event.altKey;
      // Only bringing to the front is limited to the figure. Sending back must take everything under
      // the brush, or the soft edge of the figure would stay behind as a faint outline.
      const onFigure = onMask && this.maskMode === 'front' && this.smartBrush;
      const target = onMask ? (this.maskMode === 'back' ? 'back' : 'front') : 'particles';
      // The particle area only counts where it is painted solidly, so a soft edge would make no difference there.
      const tip = onMask && this.brushTip === 'soft' ? 'soft' : 'hard';
      this.brush.begin(target, erase, onFigure ? (this.source?.maskCanvas ?? null) : null, tip);
      this.paintAt(event);
    }
  }

  private onPointerMove(event: PointerEvent): void {
    this.overCanvas = true;
    // The paint bucket fills from a point: the round outline of the brush would only mislead.
    if (this.usesBrush && !(this.tool === 'mask' && this.brushTip === 'fill') && event.pointerType !== 'touch') {
      this.showCursor(...this.toLogical(event.clientX, event.clientY));
    }
    const previous = this.pointers.get(event.pointerId);
    if (!previous) {
      return;
    }
    if (this.rightClick && Math.hypot(event.clientX - this.rightClick.x, event.clientY - this.rightClick.y) > 4) {
      this.rightClick = null;
    }
    const before = this.pinch();
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const after = this.pinch();
    if (before && after) {
      this.transform(this.gesture === 'picture', after.x, after.y, after.x - before.x, after.y - before.y, after.distance / (before.distance || 1));
    } else if (this.gesture === 'picture' || this.gesture === 'view') {
      this.transform(this.gesture === 'picture', event.clientX, event.clientY, event.clientX - previous.x, event.clientY - previous.y, 1);
    } else if (this.gesture === 'paint') {
      this.paintAt(event);
    }
  }

  private onPointerUp(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) {
      return;
    }
    if (this.gesture === 'paint') {
      this.withBrushStep(() => this.brush?.end());
    } else if (this.gesture === 'fill' && event.type === 'pointerup') {
      this.fillAt(event);
    } else if (this.rightClick && event.type === 'pointerup') {
      this.openQuickMenu(event.clientX, event.clientY);
    } else if (this.gesture === 'click' && event.type === 'pointerup') {
      const [x, y] = this.toLogical(event.clientX, event.clientY);
      // Whatever was changed before is a step of its own, and so is every single click.
      this.history.file(this.snapshot());
      this.style =
        this.tool === 'break'
          ? toggleBreak(this.style, this.breaks, Math.atan2(y - TOKEN_SIZE / 2, x - TOKEN_SIZE / 2))
          : toggleBloodSpot(this.style, coinGeometry(this.style.room), x, y, this.brushSize / 2);
    }
    if (this.pointers.size === 0) {
      // A finished drag or click is filed at once, so quick ones after each other stay separate steps.
      this.gesture = null;
      this.rightClick = null;
      clearTimeout(this.fileTimer);
      this.history.file(this.snapshot());
    }
    this.scheduleDraw();
    this.refresh();
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    // The wheel sizes the picture while it is being placed. With any other tool, or with Ctrl, it zooms the view.
    this.transform(this.tool === 'move' && !event.ctrlKey, event.clientX, event.clientY, 0, 0, event.deltaY < 0 ? 1.1 : 1 / 1.1);
  }

  /** Midpoint and distance of the first two pointers, `null` with fewer than two. */
  private pinch(): { x: number; y: number; distance: number } | null {
    const [first, second] = [...this.pointers.values()];
    return second ? { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2, distance: Math.hypot(first.x - second.x, first.y - second.y) } : null;
  }

  /** Pans by (dx, dy) screen pixels and zooms around the screen point (x, y): the picture, or the editor view. */
  private transform(picture: boolean, x: number, y: number, dx: number, dy: number, zoom: number): void {
    if (picture) {
      const [lx, ly] = this.toLogical(x, y);
      const unit = this.toLogical(x + 1, y)[0] - lx;
      this.layout = zoomLayout({ ...this.layout, x: this.layout.x + dx * unit, y: this.layout.y + dy * unit }, lx, ly, zoom);
      this.changed();
      // The size slider follows a wheel or pinch that is not part of a drag.
      if (zoom !== 1) this.refresh();
      return;
    }
    const frame = this.stageRef()?.nativeElement.parentElement?.getBoundingClientRect();
    if (!frame) {
      return;
    }
    const scale = Math.max(1, Math.min(MAX_VIEW_ZOOM, this.view.scale * zoom));
    const applied = scale / this.view.scale;
    const px = x - frame.left;
    const py = y - frame.top;
    // The view never shows anything beyond the canvas.
    const clamp = (value: number, size: number): number => Math.min(0, Math.max(size * (1 - scale), value));
    this.view = { scale, x: clamp(px - (px - this.view.x) * applied + dx, frame.width), y: clamp(py - (py - this.view.y) * applied + dy, frame.height) };
    this.applyView();
    if (zoom !== 1) this.refresh();
  }

  private applyView(): void {
    const stage = this.stageRef()?.nativeElement;
    if (stage) {
      stage.style.transform = `translate(${this.view.x}px, ${this.view.y}px) scale(${this.view.scale})`;
      // Lets the outline of the brush stay hair-thin however far the view is zoomed in.
      stage.style.setProperty('--zoom', `${this.view.scale}`);
    }
  }

  private paintAt(event: PointerEvent): void {
    const { source, brush } = this;
    if (!source || !brush) {
      return;
    }
    const [x, y, scale] = this.toLayer(event, source, brush);
    brush.lineTo(x, y, (this.brushSize / 2) * scale);
    this.scheduleDraw();
  }

  /** Fills the enclosed area under the pointer in the mask mode, or says why nothing could be filled. */
  private fillAt(event: PointerEvent): void {
    const { source, brush } = this;
    const mode = this.maskMode;
    if (!source || !brush) {
      return;
    }
    if (mode === 'auto') {
      this.notify('Füllen geht mit »Ragt heraus« oder »Hinter dem Ring«.');
      return;
    }
    const [x, y] = this.toLayer(event, source, brush);
    // Like a stroke, bringing to the front keeps to the figure: an outline then only has to close across the background.
    const clip = mode === 'front' && this.smartBrush ? source.maskCanvas : null;
    if (this.withBrushStep(() => brush.fill(mode, x, y, clip)) === 'open') {
      // An outline with a gap, or one that runs over the edge of the picture.
      this.notify('Die Fläche ist nicht rundum umrandet. Schließe die Umrandung und klicke noch einmal hinein.');
    }
    this.scheduleDraw();
  }

  /**
   * Opens the brush menu with its corner at the mouse, towards the side of the window with room (it is about
   * 22 × 10 rem). It is placed in the editor column and not fixed to the window: the page frame has a CSS
   * filter, which makes `position: fixed` relative to that frame.
   */
  private openQuickMenu(x: number, y: number): void {
    const frame = this.attachedCanvas?.closest('.editor__main')?.getBoundingClientRect();
    if (!frame) {
      return;
    }
    const { clientWidth, clientHeight } = document.documentElement;
    const left = x > clientWidth - 360;
    const up = y > clientHeight - 170;
    this.quickMenu = {
      left: left ? null : x - frame.left + 4,
      right: left ? frame.right - x + 4 : null,
      top: up ? null : y - frame.top + 4,
      bottom: up ? frame.bottom - y + 4 : null,
      at: this.toLogical(x, y),
    };
  }

  /** Shows a short notice over the canvas for a few seconds. */
  private notify(text: string): void {
    this.canvasNotice = text;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.canvasNotice = null;
      this.refresh();
    }, 4000);
  }

  /** The pointer position in pixels of the brush layers, and the factor from logical units to those pixels. */
  private toLayer(event: PointerEvent, source: TokenSource, brush: TokenBrush): [number, number, number] {
    const [x, y] = this.toLogical(event.clientX, event.clientY);
    const scale = brush.width / source.width / this.layout.scale;
    return [(x - this.layout.x) * scale, (y - this.layout.y) * scale, scale];
  }

  /** Screen position → logical token units. The canvas rectangle already includes the view zoom. */
  private toLogical(clientX: number, clientY: number): [number, number] {
    const rect = this.attachedCanvas!.getBoundingClientRect();
    return [((clientX - rect.left) / rect.width) * TOKEN_SIZE, ((clientY - rect.top) / rect.height) * TOKEN_SIZE];
  }

  /** The round brush cursor in true size at a logical position. Moved directly in the DOM, as it follows every pointer move. */
  private showCursor(x: number, y: number): void {
    const cursor = this.cursorRef()?.nativeElement;
    if (cursor) {
      const percent = (value: number): string => `${(value / TOKEN_SIZE) * 100}%`;
      Object.assign(cursor.style, { display: 'block', left: percent(x), top: percent(y), width: percent(this.brushSize), height: percent(this.brushSize) });
    }
  }

  private hideCursor(): void {
    this.overCanvas = false;
    const cursor = this.cursorRef()?.nativeElement;
    if (cursor) {
      cursor.style.display = 'none';
    }
  }

  /** Lets the template catch up after a change made outside Angular's zone, at most once per frame (a pinch reports every move). */
  private refresh(): void {
    if (this.refreshScheduled) {
      return;
    }
    this.refreshScheduled = true;
    requestAnimationFrame(() => {
      this.refreshScheduled = false;
      this.ngZone.run(() => this.cdr.markForCheck());
    });
  }
}
