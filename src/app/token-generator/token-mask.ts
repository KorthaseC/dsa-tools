/**
 * Subject mask: clean-up of the raw model output and a rough reading of the figure (head, type).
 * Works on plain arrays, so it runs anywhere and is cheap to test.
 */

/** One byte per pixel: 0 = background, 255 = subject. */
export interface Mask {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface FigureInfo {
  /** Bounding box of the figure in mask pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Head as read from the width profile, down to the neck; `null` when no neck was found. */
  head: { centerX: number; top: number; height: number } | null;
  /** Bust, whole body, or a wide creature such as a dragon with spread wings. */
  kind: 'portrait' | 'full' | 'wide';
}

/** Alpha above which a pixel counts as figure, and below which it is treated as noise. */
export const SOLID = 127;
const FAINT = 24;

/** Parts smaller than this share of the main figure are dropped as stray islands. */
const ISLAND_SHARE = 0.05;
/** Enclosed background smaller than this share of the figure is filled as a hole. */
const HOLE_SHARE = 0.01;

/** Scales a mask to the given size (nearest neighbour; the clean-up softens the edge afterwards). */
export function resizeMask(mask: Mask, width: number, height: number): Mask {
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(((y + 0.5) * mask.height) / height) * mask.width;
    for (let x = 0; x < width; x++) {
      data[y * width + x] = mask.data[row + Math.floor(((x + 0.5) * mask.width) / width)];
    }
  }
  return { data, width, height };
}

interface Components {
  labels: Int32Array;
  /** Per label (index 0 unused): pixel count and whether the part touches the picture border. */
  areas: number[];
  atBorder: boolean[];
}

/** Labels the 4-connected parts of all pixels above (`subject`) or up to (`!subject`) the threshold. */
function labelComponents(mask: Mask, subject: boolean, threshold: number): Components {
  const { data, width, height } = mask;
  const labels = new Int32Array(data.length);
  const areas = [0];
  const atBorder = [false];
  const stack = new Int32Array(data.length);
  const matches = (index: number): boolean => data[index] > threshold === subject && labels[index] === 0;

  for (let start = 0; start < data.length; start++) {
    if (!matches(start)) continue;
    const label = areas.length;
    let size = 0;
    let border = false;
    let top = 0;
    stack[top++] = start;
    labels[start] = label;
    while (top > 0) {
      const index = stack[--top];
      const x = index % width;
      const y = (index - x) / width;
      size++;
      border ||= x === 0 || y === 0 || x === width - 1 || y === height - 1;
      for (const next of [x > 0 ? index - 1 : -1, x < width - 1 ? index + 1 : -1, y > 0 ? index - width : -1, y < height - 1 ? index + width : -1]) {
        if (next >= 0 && matches(next)) {
          labels[next] = label;
          stack[top++] = next;
        }
      }
    }
    areas.push(size);
    atBorder.push(border);
  }
  return { labels, areas, atBorder };
}

/** Applies a 3-tap filter along rows and then along columns. */
function filter3(mask: Mask, combine: (a: number, b: number, c: number) => number): void {
  const { data, width, height } = mask;
  for (const [step, count, lines] of [
    [1, width, height],
    [width, height, width],
  ]) {
    const line = new Uint8Array(count);
    for (let l = 0; l < lines; l++) {
      const start = step === 1 ? l * width : l;
      for (let i = 0; i < count; i++) line[i] = data[start + i * step];
      for (let i = 0; i < count; i++) {
        data[start + i * step] = combine(line[Math.max(0, i - 1)], line[i], line[Math.min(count - 1, i + 1)]);
      }
    }
  }
}

/**
 * Cleans the raw mask in place: keeps the main figure and what belongs to it, fills small holes,
 * then pulls the edge in by about a pixel and lets it fade out, which removes background fringes.
 */
export function cleanMask(mask: Mask): Mask {
  const { data } = mask;
  // A low threshold keeps the soft edge of the figure attached to it; fainter haze is noise.
  const parts = labelComponents(mask, true, FAINT);
  const mainArea = parts.areas.reduce((max, area) => Math.max(max, area), 0);
  for (let i = 0; i < data.length; i++) {
    if (parts.areas[parts.labels[i]] < mainArea * ISLAND_SHARE) data[i] = 0;
  }

  const gaps = labelComponents(mask, false, SOLID);
  for (let i = 0; i < data.length; i++) {
    const label = gaps.labels[i];
    if (label && !gaps.atBorder[label] && gaps.areas[label] < mainArea * HOLE_SHARE) data[i] = 255;
  }

  filter3(mask, Math.min);
  filter3(mask, (a, b, c) => (a + 2 * b + c) >> 2);
  return mask;
}

/**
 * Reads the figure from the width of the mask row by row: narrow at the top (head), a waist (neck),
 * then wider (shoulders). Only the longest run of each row counts, so a blade or a staff next to the
 * head does not shift it. Returns `null` for an empty mask.
 */
export function analyzeFigure(mask: Mask): FigureInfo | null {
  const { data, width, height } = mask;
  const rowWidth = new Int32Array(height);
  const rowCenter = new Float32Array(height);
  let left = width;
  let right = -1;
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    let run = 0;
    for (let x = 0; x < width; x++) {
      run = data[y * width + x] > SOLID ? run + 1 : 0;
      if (!run) continue;
      if (run > rowWidth[y]) {
        rowWidth[y] = run;
        rowCenter[y] = x - (run - 1) / 2;
      }
      if (x < left) left = x;
      if (x > right) right = x;
      if (top < 0) top = y;
      bottom = y;
    }
  }
  if (top < 0) return null;

  const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  const head = findHead(rowWidth, rowCenter, top, bottom, box.width);
  let kind: FigureInfo['kind'];
  if (box.width > box.height * 1.35) kind = 'wide';
  else if (head) kind = bottom - head.top > head.height * 4.2 ? 'full' : 'portrait';
  else kind = box.height > box.width * 1.9 ? 'full' : 'portrait';
  return { ...box, head, kind };
}

function findHead(rowWidth: Int32Array, rowCenter: Float32Array, top: number, bottom: number, figureWidth: number): FigureInfo['head'] {
  // Thin things above the head (hair tips, horns, a raised blade) are skipped by asking for a minimum width.
  const minHeadWidth = figureWidth * 0.08;
  let headTop = -1;
  let widestRow = top;
  for (let y = top; y <= bottom; y++) {
    if (headTop < 0 && rowWidth[y] < minHeadWidth) continue;
    if (headTop < 0) headTop = y;
    if (rowWidth[y] > rowWidth[widestRow] || widestRow < headTop) widestRow = y;
    const widest = rowWidth[widestRow];
    if (rowWidth[y] > widest * 0.8) continue;

    // A narrowing: it is a neck when the figure gets clearly wider than the head soon after.
    const reach = Math.min(bottom, y + Math.max(8, (y - headTop) * 1.5));
    let neck = y;
    for (let below = y; below <= reach; below++) {
      if (rowWidth[below] < rowWidth[neck]) neck = below;
      if (rowWidth[below] > widest * 1.35) {
        return { centerX: rowCenter[widestRow], top: headTop, height: neck - headTop + 1 };
      }
    }
  }
  return null;
}
