/**
 * Brush layers of the editor, in picture coordinates: "to the front", "to the back" and the area
 * particles start in. A pixel is on at most one of the first two; where neither is set the automatic
 * rule decides. Each stroke can be undone.
 */

import { createCanvas, type PaintLayers } from './token-model';

export type PaintTarget = 'front' | 'back' | 'particles';

/** Edge of the brush tip: crisp, or fading out over the whole radius (hair, fur, smoke). */
export type BrushTip = 'hard' | 'soft';

/** What a fill did: filled an enclosed area, found the area open to the edge of the picture, or had nothing to fill. */
export type FillResult = 'filled' | 'open' | 'nothing';

const MAX_UNDO = 30;
/** Painted pixels from this opacity on bound a fill. Fainter ones, like the fading edge of a soft stroke, get filled. */
const FILL_WALL = 192;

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
  tip: BrushTip;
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
   * @param tip    Edge of the dabs.
   */
  public begin(target: PaintTarget, erase = false, clip: HTMLCanvasElement | null = null, tip: BrushTip = 'hard'): void {
    const layers = target === 'particles' ? [this.particles] : target === 'front' ? [this.front, this.back] : [this.back, this.front];
    const backups = layers.map((layer) => {
      const backup = this.backups.get(layer)!;
      const ctx = backup.getContext('2d')!;
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.drawImage(layer, 0, 0);
      return backup;
    });
    this.stroke = { layers, backups, erase, clip, tip, last: null, area: [this.width, this.height, 0, 0] };
  }

  /**
   * Fills the area around (x, y) that is enclosed by what was painted on the target layer, like a paint
   * bucket. With a clip, everything off the clip bounds the area as well, so an outline only has to
   * close across the background. One step that can be undone.
   * Nothing changes when the area is open (it reaches the edge of the picture: the outline has a gap)
   * or when (x, y) lies on the outline, off the clip or off the picture.
   */
  public fill(target: 'front' | 'back', x: number, y: number, clip: HTMLCanvasElement | null = null): FillResult {
    const { width, height } = this;
    const sx = Math.floor(x);
    const sy = Math.floor(y);
    if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
      return 'nothing';
    }
    const painted = (target === 'front' ? this.front : this.back).getContext('2d')!.getImageData(0, 0, width, height).data;
    const allowed = clip?.getContext('2d')!.getImageData(0, 0, width, height).data;
    const free = (index: number): boolean => painted[index * 4 + 3] < FILL_WALL && (!allowed || allowed[index * 4 + 3] > 0);
    const start = sy * width + sx;
    if (!free(start)) {
      return 'nothing';
    }

    // Flood fill over the free pixels; each one is put on the stack at most once.
    const region = new Uint8Array(width * height);
    const stack = new Int32Array(width * height);
    let top = 0;
    stack[top++] = start;
    region[start] = 1;
    let left = sx;
    let upper = sy;
    let right = sx;
    let lower = sy;
    const visit = (next: number): void => {
      if (!region[next] && free(next)) {
        region[next] = 1;
        stack[top++] = next;
      }
    };
    while (top) {
      const index = stack[--top];
      const px = index % width;
      const py = (index - px) / width;
      if (px === 0 || py === 0 || px === width - 1 || py === height - 1) {
        return 'open';
      }
      left = Math.min(left, px);
      upper = Math.min(upper, py);
      right = Math.max(right, px);
      lower = Math.max(lower, py);
      visit(index - 1);
      visit(index + 1);
      visit(index - width);
      visit(index + width);
    }

    // The area grows by one pixel into its border, so no faint seam stays between the fill and the outline.
    const ax = left - 1;
    const ay = upper - 1;
    const image = new ImageData(right - left + 3, lower - upper + 3);
    const set = (px: number, py: number): void => {
      image.data[((py - ay) * image.width + (px - ax)) * 4 + 3] = 255;
    };
    for (let py = upper; py <= lower; py++) {
      for (let px = left; px <= right; px++) {
        if (region[py * width + px]) {
          set(px, py);
          set(px - 1, py);
          set(px + 1, py);
          set(px, py - 1);
          set(px, py + 1);
        }
      }
    }
    const shape = this.dab;
    shape.width = image.width;
    shape.height = image.height;
    shape.getContext('2d')!.putImageData(image, 0, 0);

    this.begin(target);
    const stroke = this.stroke!;
    const [layer, other] = stroke.layers;
    this.composite(other, shape, ax, ay, 'destination-out');
    if (clip) {
      this.composite(shape, clip, -ax, -ay, 'destination-in');
    }
    this.composite(layer, shape, ax, ay, 'source-over');
    stroke.area = [ax, ay, ax + image.width, ay + image.height];
    this.end();
    return 'filled';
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

  /** Draws `image` onto `canvas` at (x, y) with the given operation and leaves the canvas in its normal mode. */
  private composite(canvas: HTMLCanvasElement, image: HTMLCanvasElement, x: number, y: number, operation: GlobalCompositeOperation): void {
    const ctx = canvas.getContext('2d')!;
    ctx.globalCompositeOperation = operation;
    ctx.drawImage(image, x, y);
    ctx.globalCompositeOperation = 'source-over';
  }

  /** One round dab with the stroke's tip. */
  private stamp(stroke: Stroke, x: number, y: number, radius: number): void {
    const size = Math.ceil(radius * 2);
    const dab = this.dab.getContext('2d')!;
    this.dab.width = this.dab.height = size;
    // Hard: solid with a one-pixel edge against jagged steps. Soft: fades out over the whole radius, steeply
    // enough that the many overlapping dabs of a stroke still leave a soft edge instead of adding up to a hard one.
    const soft = stroke.tip === 'soft';
    const gradient = dab.createRadialGradient(radius, radius, soft ? 0 : Math.max(0, radius - 1), radius, radius, radius);
    gradient.addColorStop(0, '#000');
    if (soft) {
      gradient.addColorStop(0.5, 'rgba(0, 0, 0, 0.25)');
    }
    gradient.addColorStop(1, 'transparent');
    dab.fillStyle = gradient;
    dab.fillRect(0, 0, size, size);
    // What a stroke takes away, it takes away with the whole dab. Only what it paints is limited to
    // the clip: a clip with a soft edge would otherwise leave a faint outline standing.
    const [target, ...others] = stroke.layers;
    (stroke.erase ? stroke.layers : others).forEach((canvas) => this.composite(canvas, this.dab, x - radius, y - radius, 'destination-out'));
    if (!stroke.erase) {
      if (stroke.clip) {
        this.composite(this.dab, stroke.clip, radius - x, radius - y, 'destination-in');
      }
      this.composite(target, this.dab, x - radius, y - radius, 'source-over');
    }
    const area = stroke.area;
    stroke.area = [Math.min(area[0], x - radius), Math.min(area[1], y - radius), Math.max(area[2], x + radius + 1), Math.max(area[3], y + radius + 1)];
  }
}
