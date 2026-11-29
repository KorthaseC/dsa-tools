/**
 * Brush layers of the editor, in picture coordinates: "to the front", "to the back" and the area
 * particles start in. A pixel is on at most one of the first two; where neither is set the automatic
 * rule decides. Each stroke can be undone.
 */

import { createCanvas, type PaintLayers } from './token-model';

export type PaintTarget = 'front' | 'back' | 'particles';

const MAX_UNDO = 30;

/**
 * The pixels one stroke changed, limited to the area it touched. They hold the state to go back (or
 * forward) to and are swapped with the canvas on every undo and redo, so a step keeps only one copy.
 */
interface Step {
  layers: HTMLCanvasElement[];
  x: number;
  y: number;
  width: number;
  height: number;
  pixels: ImageData[];
}

interface Stroke {
  /** The painted layer first, then the layers the stroke erases from. */
  layers: HTMLCanvasElement[];
  /** The layers as they were before the stroke, in the same order. */
  backups: HTMLCanvasElement[];
  erase: boolean;
  clip: HTMLCanvasElement | null;
  last: [number, number] | null;
  /** Touched area as left, top, right, bottom. */
  area: [number, number, number, number];
}

export class TokenBrush implements PaintLayers {
  public readonly front: HTMLCanvasElement;
  public readonly back: HTMLCanvasElement;
  public readonly particles: HTMLCanvasElement;
  public revision = 0;
  public hasParticleArea = false;
  /** Counts the steps filed for undo, so a caller can tell whether an action added one. */
  public strokes = 0;

  private readonly undoSteps: Step[] = [];
  private redoSteps: Step[] = [];
  private stroke: Stroke | null = null;
  private readonly dab = createCanvas(1);
  /** One backup per layer, reused by every stroke: two new full-size canvases per stroke strain Safari's canvas memory. */
  private readonly backups: Map<HTMLCanvasElement, HTMLCanvasElement>;

  constructor(
    public readonly width: number,
    public readonly height: number
  ) {
    this.front = createCanvas(width, height);
    this.back = createCanvas(width, height);
    this.particles = createCanvas(width, height);
    this.backups = new Map([this.front, this.back, this.particles].map((layer) => [layer, createCanvas(width, height)]));
  }

  /**
   * Starts a stroke.
   * @param erase  Removes the correction instead of painting it, so the automatic rule applies again.
   * @param clip   Limits the stroke to this mask ("smart brush": paint roughly, only the figure is taken).
   */
  public begin(target: PaintTarget, erase = false, clip: HTMLCanvasElement | null = null): void {
    const layers = target === 'particles' ? [this.particles] : target === 'front' ? [this.front, this.back] : [this.back, this.front];
    const backups = layers.map((layer) => {
      const backup = this.backups.get(layer)!;
      const ctx = backup.getContext('2d')!;
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.drawImage(layer, 0, 0);
      return backup;
    });
    this.stroke = { layers, backups, erase, clip, last: null, area: [this.width, this.height, 0, 0] };
  }

  /** Continues the stroke to (x, y) in layer pixels, with dabs close enough to give one even line. */
  public lineTo(x: number, y: number, radius: number): void {
    const stroke = this.stroke;
    if (!stroke) {
      return;
    }
    const [fromX, fromY] = stroke.last ?? [x, y];
    const steps = Math.max(1, Math.ceil(Math.hypot(x - fromX, y - fromY) / Math.max(1, radius / 3)));
    for (let step = stroke.last ? 1 : steps; step <= steps; step++) {
      this.stamp(stroke, fromX + ((x - fromX) * step) / steps, fromY + ((y - fromY) * step) / steps, radius);
    }
    stroke.last = [x, y];
    this.hasParticleArea ||= stroke.layers[0] === this.particles && !stroke.erase;
    this.revision++;
  }

  /** Ends the stroke and files it for undo. */
  public end(): void {
    const stroke = this.stroke;
    this.stroke = null;
    if (!stroke) {
      return;
    }
    const x = Math.max(0, Math.floor(stroke.area[0]));
    const y = Math.max(0, Math.floor(stroke.area[1]));
    const width = Math.min(this.width, Math.ceil(stroke.area[2])) - x;
    const height = Math.min(this.height, Math.ceil(stroke.area[3])) - y;
    if (width <= 0 || height <= 0) {
      return;
    }
    const pixels = stroke.backups.map((backup) => backup.getContext('2d')!.getImageData(x, y, width, height));
    this.undoSteps.push({ layers: stroke.layers, x, y, width, height, pixels });
    this.strokes++;
    if (this.undoSteps.length > MAX_UNDO) {
      this.undoSteps.shift();
    }
    this.redoSteps = [];
    this.changed();
  }

  /**
   * Drops the running stroke, e.g. when a second finger turns it into a pinch. The layers go back to
   * how they were before it; undo and redo stay exactly as they were.
   */
  public cancel(): void {
    const stroke = this.stroke;
    this.stroke = null;
    if (!stroke) {
      return;
    }
    stroke.layers.forEach((layer, index) => {
      const ctx = layer.getContext('2d')!;
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(stroke.backups[index], 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    });
    this.changed();
  }

  public undo(): void {
    this.apply(this.undoSteps, this.redoSteps);
  }

  public redo(): void {
    this.apply(this.redoSteps, this.undoSteps);
  }

  /** Discards the particle area, or both corrections of the front, as one step that can be undone. */
  public clear(target: PaintTarget): void {
    this.begin(target);
    const stroke = this.stroke!;
    stroke.layers.forEach((canvas) => canvas.getContext('2d')!.clearRect(0, 0, this.width, this.height));
    stroke.area = [0, 0, this.width, this.height];
    this.end();
  }

  /** Puts the step's pixels back and keeps the ones they replace, for the way back. */
  private apply(from: Step[], to: Step[]): void {
    const step = from.pop();
    if (!step) {
      return;
    }
    step.pixels = step.layers.map((canvas, index) => {
      const ctx = canvas.getContext('2d')!;
      const replaced = ctx.getImageData(step.x, step.y, step.width, step.height);
      ctx.putImageData(step.pixels[index], step.x, step.y);
      return replaced;
    });
    to.push(step);
    this.changed();
  }

  private changed(): void {
    this.revision++;
    // Read at a tenth of the size: enough to tell whether anything is painted at all.
    const probe = createCanvas(Math.ceil(this.width / 10), Math.ceil(this.height / 10));
    const ctx = probe.getContext('2d')!;
    ctx.drawImage(this.particles, 0, 0, probe.width, probe.height);
    this.hasParticleArea = ctx.getImageData(0, 0, probe.width, probe.height).data.some((value, index) => index % 4 === 3 && value > 8);
  }

  /** One soft round dab. */
  private stamp(stroke: Stroke, x: number, y: number, radius: number): void {
    const size = Math.ceil(radius * 2);
    const dab = this.dab.getContext('2d')!;
    this.dab.width = this.dab.height = size;
    const gradient = dab.createRadialGradient(radius, radius, radius * 0.5, radius, radius, radius);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(1, 'transparent');
    dab.fillStyle = gradient;
    dab.fillRect(0, 0, size, size);
    const apply = (canvas: HTMLCanvasElement, operation: GlobalCompositeOperation): void => {
      const ctx = canvas.getContext('2d')!;
      ctx.globalCompositeOperation = operation;
      ctx.drawImage(this.dab, x - radius, y - radius);
    };
    // What a stroke takes away, it takes away with the whole dab. Only what it paints is limited to
    // the clip: a clip with a soft edge would otherwise leave a faint outline standing.
    const [target, ...others] = stroke.layers;
    (stroke.erase ? stroke.layers : others).forEach((canvas) => apply(canvas, 'destination-out'));
    if (!stroke.erase) {
      if (stroke.clip) {
        dab.globalCompositeOperation = 'destination-in';
        dab.drawImage(stroke.clip, radius - x, radius - y);
      }
      apply(target, 'source-over');
    }
    const area = stroke.area;
    stroke.area = [Math.min(area[0], x - radius), Math.min(area[1], y - radius), Math.max(area[2], x + radius + 1), Math.max(area[3], y + radius + 1)];
  }
}
