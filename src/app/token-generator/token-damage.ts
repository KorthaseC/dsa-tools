/**
 * Damage to the ring, as if something had punched through it: where the figure bursts through, the
 * ring shatters into thick pieces that fly off, and cracks run on from the broken ends. The injury
 * stages use the same pieces, up to a ring that has fallen apart. Everything hangs on `style.seed`, so
 * the preview equals the export and every injury stage builds on the one before.
 */

import { isFront, type Front } from './token-front';
import { TAU, TOKEN_SIZE, createRng, drawLayer, layer, polar, type CoinGeometry, type Point, type TokenStyle } from './token-model';

/** A place where the ring is broken open. */
export interface RingBreak {
  /** Centre and angular width in radians (0 = right, clockwise on screen). */
  angle: number;
  width: number;
  manual: boolean;
}

/** Desaturation and darkening of a layer, both 0..1. */
export interface Tone {
  gray: number;
  dark: number;
}

export interface InjuryStage {
  label: string;
  /** Optional pairing with the DSA5 pain levels (¾, ½, ¼ of the LeP, 5 LeP or less). */
  hint: string;
  cracks: number;
  /** Chunks broken off the edge of the ring. */
  notches: number;
  /** Places where the ring is broken right through. */
  bursts: number;
  ring: Tone;
  figure: Tone;
}

export const INJURY_STAGES: InjuryStage[] = [
  { label: 'Unverletzt', hint: 'volle LeP', cracks: 0, notches: 0, bursts: 0, ring: { gray: 0, dark: 0 }, figure: { gray: 0, dark: 0 } },
  { label: 'Angeschlagen', hint: 'Schmerz I', cracks: 3, notches: 0, bursts: 0, ring: { gray: 0, dark: 0 }, figure: { gray: 0, dark: 0 } },
  { label: 'Verwundet', hint: 'Schmerz II', cracks: 6, notches: 2, bursts: 0, ring: { gray: 0, dark: 0.05 }, figure: { gray: 0.3, dark: 0 } },
  { label: 'Schwer verwundet', hint: 'Schmerz III', cracks: 9, notches: 4, bursts: 0, ring: { gray: 0.2, dark: 0.2 }, figure: { gray: 0.6, dark: 0.1 } },
  { label: 'Kampfunfähig', hint: 'Schmerz IV', cracks: 12, notches: 5, bursts: 1, ring: { gray: 0.4, dark: 0.3 }, figure: { gray: 0.8, dark: 0.3 } },
  { label: 'Tot', hint: '0 LeP oder weniger', cracks: 14, notches: 6, bursts: 5, ring: { gray: 1, dark: 0.3 }, figure: { gray: 1, dark: 0.35 } },
];

const DEAD = 5;
/** A dead token is broken in this many places, evenly spread. Stage 4 already shows the first of them. */
const DEAD_BURSTS = INJURY_STAGES[DEAD].bursts;
const BINS = 180;
const MANUAL_BREAK_WIDTH = 0.3;
const CRACK = 'rgba(14, 7, 2, 0.95)';
const GLINT = 'rgba(255, 246, 220, 0.5)';
/** How thick the ring looks where it is broken, in logical units. */
const THICKNESS = 9;

/** Smallest distance between two angles. */
function angleBetween(a: number, b: number): number {
  return Math.abs(((a - b + Math.PI * 3) % TAU) - Math.PI);
}

/**
 * Finds the places where the front crosses the ring outwards, one break per group of neighbouring
 * angles: head, blade and wing each get their own. Breaks set or removed by hand are applied on top.
 */
export function findBreaks(front: Front | null, geo: CoinGeometry, style: TokenStyle): RingBreak[] {
  const breaks: RingBreak[] = [];
  if (!style.shatter) {
    return breaks;
  }
  // Looking at the outer edge of the ring: whatever reaches it has gone through the ring.
  const crosses = (bin: number): boolean => isFront(front!, ...polar(geo, (bin / BINS) * TAU, geo.rOut * 0.97));
  // Start at a free angle, so no group wraps around. A ring that is covered all the way has no break.
  let start = 0;
  while (front && start < BINS && crosses(start)) start++;
  if (front && start < BINS) {
    let first = -1;
    let last = -1;
    for (let step = 1; step <= BINS + 3; step++) {
      if (step < BINS && crosses((start + step) % BINS)) {
        if (first < 0) first = step;
        last = step;
      } else if (first >= 0 && step - last > 2) {
        const angle = (((start + (first + last) / 2) / BINS) * TAU) % TAU;
        const width = ((last - first + 1) / BINS) * TAU;
        if (!style.removedBreaks.some((removed) => angleBetween(removed, angle) < width / 2 + 0.05)) {
          breaks.push({ angle, width, manual: false });
        }
        first = -1;
      }
    }
  }
  return [...breaks, ...style.extraBreaks.map((angle) => ({ angle, width: MANUAL_BREAK_WIDTH, manual: true }))];
}

/** Click with the break tool: removes the break at this angle, or sets a new one. Returns the changed style. */
export function toggleBreak(style: TokenStyle, breaks: RingBreak[], angle: number): TokenStyle {
  const hit = breaks.find((entry) => angleBetween(entry.angle, angle) < entry.width / 2 + 0.06);
  if (hit?.manual) {
    return { ...style, extraBreaks: style.extraBreaks.filter((entry) => entry !== hit.angle) };
  }
  if (hit) {
    return { ...style, removedBreaks: [...style.removedBreaks, hit.angle] };
  }
  // Clicking where a detected break was removed brings it back.
  const restored = style.removedBreaks.filter((entry) => angleBetween(entry, angle) > 0.2);
  if (restored.length < style.removedBreaks.length) {
    return { ...style, removedBreaks: restored };
  }
  return { ...style, shatter: style.shatter || 0.5, extraBreaks: [...style.extraBreaks, angle] };
}

/** Desaturates and darkens a layer in place without touching its transparency. */
export function applyTone(ctx: CanvasRenderingContext2D, tone: Tone): void {
  if (!tone.gray && !tone.dark) {
    return;
  }
  const original = layer('tone', ctx.canvas.width);
  drawLayer(original, ctx);
  ctx.globalCompositeOperation = 'saturation';
  ctx.globalAlpha = tone.gray;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-in';
  drawLayer(ctx, original);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = `rgba(0, 0, 0, ${tone.dark})`;
  ctx.fillRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
  ctx.globalCompositeOperation = 'source-over';
}

/** A piece broken out of the ring: its outline where it sat, and where it has ended up. */
interface Chunk {
  shape: Point[];
  /** New place of its centre. */
  to: Point;
  /** How far it has turned, in radians. */
  turn: number;
}

/** A stretch of the ring that is broken right through. */
interface Burst {
  angle: number;
  /** Half its angular width. */
  half: number;
  /** 0..1: how far the chunks fly and how far the cracks run. */
  power: number;
  rng: () => number;
}

/** Draws the coin with all damage of the current style onto a cleared layer. */
export function drawRing(ctx: CanvasRenderingContext2D, coin: CanvasImageSource, geo: CoinGeometry, style: TokenStyle, breaks: RingBreak[]): void {
  const drawCoin = (target: CanvasRenderingContext2D): void => target.drawImage(coin, geo.center - geo.half, geo.center - geo.half, geo.half * 2, geo.half * 2);
  const stage = INJURY_STAGES[style.injury];
  const ringWidth = geo.rOut - geo.rIn;
  // One generator per element: element n looks the same at every stage, later stages only add more.
  const rngFor = (kind: number, index: number): (() => number) => createRng(style.seed * 7919 + kind * 104729 + index * 613);
  const chunks: Chunk[] = [];
  drawCoin(ctx);

  const turn = rngFor(0, 0)() * TAU;
  const bursts: Burst[] = [
    ...breaks.map((entry, index) => ({ angle: entry.angle, half: entry.width / 2 + 0.05, power: style.shatter, rng: rngFor(1, index) })),
    ...Array.from({ length: stage.bursts }, (_, index): Burst => {
      const rng = rngFor(2, index);
      return { angle: turn + ((index + (rng() - 0.5) * 0.4) / DEAD_BURSTS) * TAU, half: 0.08 + rng() * 0.07, power: 0.6, rng };
    }),
  ];

  // Cracks: those of the injury stages start at an edge, those of a burst at its broken ends.
  for (let index = 0; index < stage.cracks; index++) {
    const rng = rngFor(3, index);
    drawCrack(ctx, rng, geo, rng() * TAU, rng() < 0.5 ? -1 : 1, rng() < 0.5 ? 0 : 1, 0.12 + rng() * 0.25, 3 + style.injury * 0.7);
  }
  for (const burst of bursts) {
    for (const side of [-1, 1]) {
      // One crack per end, two after a hard blow, starting apart from each other across the ring.
      const count = burst.power > 0.5 ? 2 : 1;
      for (let index = 0; index < count; index++) {
        const travel = (0.25 + burst.rng() * 0.5) * (0.5 + burst.power);
        drawCrack(ctx, burst.rng, geo, burst.angle + side * burst.half, side, (index + 0.2 + burst.rng() * 0.6) / count, travel, 4 + burst.power * 3);
      }
    }
    chunks.push(...burstChunks(burst, geo));
  }
  for (let index = 0; index < stage.notches; index++) {
    const rng = rngFor(5, index);
    const angle = rng() * TAU;
    const outer = rng() < 0.7;
    // Mostly inside the ring, so the chunk that comes off is ring and not just its rim.
    const size = ringWidth * (0.3 + rng() * 0.2);
    const shape = jaggedBlob(rng, polar(geo, angle, outer ? geo.rOut - size * 0.5 : geo.rIn + size * 0.5), size);
    // A chunk off the outer edge drops away from the coin, one off the inner edge into its hole.
    chunks.push({
      shape,
      to: polar(geo, angle + (rng() - 0.5) * 0.3, outer ? geo.rOut + ringWidth * (0.3 + rng() * 0.6) : geo.rIn - ringWidth * 0.5),
      turn: (rng() - 0.5) * 2,
    });
  }
  if (!chunks.length) {
    return;
  }

  // The chunks leave the ring: a dark edge on what remains, then the gap itself.
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (const chunk of chunks) addPath(ctx, chunk.shape);
  ctx.globalCompositeOperation = 'source-atop';
  ctx.strokeStyle = CRACK;
  ctx.lineWidth = 13;
  ctx.stroke();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.lineWidth = 10;
  ctx.fill();
  ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';

  if (style.injury === DEAD) {
    driftApart(
      ctx,
      rngFor(6, 0),
      geo,
      bursts.slice(breaks.length).map((burst) => burst.angle)
    );
  }

  // The chunks themselves, where they ended up, cut from the undamaged coin.
  const tops = layer('chunk-tops', ctx.canvas.width);
  for (const chunk of chunks) {
    const [mx, my] = centroid(chunk.shape);
    tops.save();
    tops.translate(...chunk.to);
    tops.rotate(chunk.turn);
    tops.translate(-mx, -my);
    tops.beginPath();
    addPath(tops, chunk.shape);
    tops.clip();
    drawCoin(tops);
    // A light edge, as on a freshly broken piece.
    tops.globalCompositeOperation = 'source-atop';
    tops.strokeStyle = GLINT;
    tops.lineWidth = 3;
    tops.stroke();
    tops.restore();
  }
  // Ring and chunks get a side face, which is what makes them look thick: the same shapes stacked
  // downwards and darkened. The ring only shows it inside the gaps the chunks left.
  const pixels = ctx.getTransform().a; // shadows are measured in canvas pixels, not in logical units
  const debris = layer('chunks', ctx.canvas.width);
  extrude(debris, tops);
  drawLayer(debris, tops);
  const whole = layer('ring-whole', ctx.canvas.width);
  drawLayer(whole, ctx);
  const sides = layer('ring-sides', ctx.canvas.width);
  extrude(sides, whole);
  ctx.save();
  ctx.beginPath();
  for (const chunk of chunks) addPath(ctx, chunk.shape);
  ctx.clip();
  ctx.globalCompositeOperation = 'destination-over';
  drawLayer(ctx, sides);
  ctx.restore();
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.6)';
  ctx.shadowBlur = 5 * pixels;
  ctx.shadowOffsetY = 3 * pixels;
  drawLayer(ctx, debris);
  ctx.restore();
}

/** Draws the side faces of whatever is on `top`: its shapes stacked downwards, darkened. */
function extrude(ctx: CanvasRenderingContext2D, top: CanvasRenderingContext2D): void {
  for (let depth = THICKNESS; depth > 0; depth -= 1.5) {
    ctx.drawImage(top.canvas, depth * 0.35, depth, TOKEN_SIZE, TOKEN_SIZE);
  }
  ctx.globalCompositeOperation = 'source-atop';
  ctx.fillStyle = 'rgba(22, 12, 3, 0.72)';
  ctx.fillRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
  ctx.globalCompositeOperation = 'source-over';
}

/**
 * Shatters a stretch of the ring. It is first cut across into blocks about as long as the ring is
 * wide, then the largest pieces are split again and again, the more the harder the blow. So the
 * pieces fit together exactly into what is missing. They fan out from the middle of the break.
 */
function burstChunks(burst: Burst, geo: CoinGeometry): Chunk[] {
  const { rng, angle, half, power } = burst;
  const ringWidth = geo.rOut - geo.rIn;
  const middle = (geo.rIn + geo.rOut) / 2;
  // Beyond both edges of the coin as it is drawn, so no sliver of its rim is left standing.
  const inner = geo.rIn - ringWidth * 0.3;
  const outer = geo.half * 1.03;
  const count = Math.max(1, Math.min(6, Math.round((2 * half * middle) / (ringWidth * 1.1))));
  // Jagged cuts across the ring; the first and the last are the ends of what remains.
  const cuts = Array.from({ length: count + 1 }, (_, index) => {
    const at = angle - half + (2 * half * (index + (index % count ? (rng() - 0.5) * 0.5 : 0))) / count;
    return [0, 0.25, 0.5, 0.75, 1].map((t) => polar(geo, at + (rng() - 0.5) * 0.3 * (ringWidth / middle), inner + t * (outer - inner)));
  });
  const arc = (radius: number, from: Point, to: Point): Point[] => {
    const start = Math.atan2(from[1] - geo.center, from[0] - geo.center);
    const sweep = (Math.atan2(to[1] - geo.center, to[0] - geo.center) - start + TAU * 2) % TAU;
    return Array.from({ length: Math.floor(sweep / 0.08) }, (_, step) => polar(geo, start + (step + 1) * 0.08, radius));
  };
  let pieces = cuts.slice(1).map((right, index) => {
    const left = cuts[index];
    return [...left, ...arc(outer, left[4], right[4]), ...[...right].reverse(), ...arc(inner, left[0], right[0]).reverse()];
  });
  for (let split = Math.round(power * 4 * count); split > 0; split--) {
    const largest = pieces.reduce((best, piece) => (area(piece) > area(best) ? piece : best));
    pieces = [...pieces.filter((piece) => piece !== largest), ...splitPiece(largest, rng)];
  }
  // Crumbs: small bits from the same stretch of the ring.
  for (let crumb = 2 + Math.round(power * 10); crumb > 0; crumb--) {
    pieces.push(jaggedBlob(rng, polar(geo, angle + (rng() - 0.5) * 2 * half, geo.rIn + rng() * ringWidth), ringWidth * (0.07 + rng() * 0.1)).slice(0, 4));
  }

  return pieces.map((shape) => {
    const [x, y] = centroid(shape);
    // Away from the middle of the break and outwards; what sits further from the middle flies further aside.
    const offCentre = ((Math.atan2(y - geo.center, x - geo.center) - angle + Math.PI * 3) % TAU) - Math.PI;
    const aside = angle + offCentre * (1.5 + rng() * 1.5 * power) + Math.sign(offCentre) * 0.04;
    // Always clear of the ring: a piece that broke out does not come to rest on what is left of it.
    const distance = geo.rOut + ringWidth * (0.45 + rng() ** 2 * 2.4 * power) + (Math.hypot(x - geo.center, y - geo.center) - middle) * 0.5;
    return { shape, to: polar(geo, aside, distance), turn: (rng() - 0.5) * 2.8 * (0.4 + power) };
  });
}

/** Area of a polygon. */
function area(points: Point[]): number {
  let twice = 0;
  points.forEach(([x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    twice += x * nextY - nextX * y;
  });
  return Math.abs(twice) / 2;
}

/** Splits a piece in two along a straight line through its middle, in a random direction. */
function splitPiece(points: Point[], rng: () => number): Point[][] {
  const [cx, cy] = centroid(points);
  const direction = rng() * Math.PI;
  const side = ([x, y]: Point): number => (x - cx) * Math.cos(direction) + (y - cy) * Math.sin(direction);
  const halves: Point[][] = [[], []];
  points.forEach((point, index) => {
    const next = points[(index + 1) % points.length];
    const [here, there] = [side(point), side(next)];
    halves[here >= 0 ? 0 : 1].push(point);
    if (here >= 0 !== there >= 0) {
      const t = here / (here - there);
      const crossing: Point = [point[0] + (next[0] - point[0]) * t, point[1] + (next[1] - point[1]) * t];
      halves[0].push(crossing);
      halves[1].push(crossing);
    }
  });
  return halves.filter((piece) => piece.length > 2);
}

function jaggedBlob(rng: () => number, [x, y]: Point, radius: number): Point[] {
  const corners = 5 + Math.floor(rng() * 3);
  return Array.from({ length: corners }, (_, index): Point => {
    const angle = (index / corners) * TAU;
    const reach = radius * (0.65 + rng() * 0.6);
    return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
  });
}

function centroid(points: Point[]): Point {
  return [points.reduce((sum, point) => sum + point[0], 0) / points.length, points.reduce((sum, point) => sum + point[1], 0) / points.length];
}

function addPath(ctx: CanvasRenderingContext2D, points: Point[], close = true): void {
  points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  if (close) ctx.closePath();
}

/**
 * A crack, only where the ring is: wide where it starts and running out to a point, with a branch.
 * It leaves `angle` towards `side` (−1 or 1) and wanders across the ring from `across` (0 inner edge … 1 outer edge).
 */
function drawCrack(
  ctx: CanvasRenderingContext2D,
  rng: () => number,
  geo: CoinGeometry,
  angle: number,
  side: number,
  across: number,
  travel: number,
  width: number
): void {
  const ringWidth = geo.rOut - geo.rIn;
  const line = (from: number, start: number, reach: number, drift: number, steps: number): Point[] =>
    Array.from({ length: steps + 1 }, (_, step) => {
      const t = step / steps;
      const radial = Math.min(1.1, Math.max(-0.1, start + drift * t + (step ? (rng() - 0.5) * 0.3 : 0)));
      return polar(geo, from + side * reach * t + (step ? (rng() - 0.5) * 0.03 : 0), geo.rIn + radial * ringWidth);
    });
  const drift = (across < 0.5 ? 1 : -1) * (0.3 + rng() * 0.6);
  const main = line(angle, across, travel, drift, 6);
  const forkAt = 2 + Math.floor(rng() * 2);
  const fork = line(angle + (side * travel * forkAt) / 6, Math.min(1, Math.max(0, across + (drift * forkAt) / 6)), travel * 0.45, -drift, 3);

  ctx.globalCompositeOperation = 'source-atop';
  for (const [points, root] of [
    [main, width],
    [fork, width * 0.55],
  ] as const) {
    // The outline of the crack: out along one side, back along the other, ever narrower.
    const sides: Point[][] = [[], []];
    points.forEach(([x, y], index) => {
      const [nx, ny] = points[Math.min(points.length - 1, index + 1)];
      const [px, py] = points[Math.max(0, index - 1)];
      const length = Math.hypot(nx - px, ny - py) || 1;
      const half = (root * (1 - index / (points.length - 1)) + 0.4) / 2;
      sides[0].push([x - ((ny - py) / length) * half, y + ((nx - px) / length) * half]);
      sides[1].push([x + ((ny - py) / length) * half, y - ((nx - px) / length) * half]);
    });
    ctx.beginPath();
    addPath(ctx, [...sides[0], ...sides[1].reverse()]);
    ctx.fillStyle = CRACK;
    ctx.fill();
    // A light ridge along one side, where the edge catches the light.
    ctx.beginPath();
    addPath(ctx, sides[0], false);
    ctx.strokeStyle = GLINT;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
}

/** Lets the arcs between the broken places drift apart and tilt, as if the frame had crumbled. */
function driftApart(ctx: CanvasRenderingContext2D, rng: () => number, geo: CoinGeometry, angles: number[]): void {
  const whole = layer('ring-whole', ctx.canvas.width);
  drawLayer(whole, ctx);
  ctx.clearRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
  const edges = [...angles].sort((a, b) => a - b);
  edges.forEach((from, index) => {
    const to = edges[index + 1] ?? edges[0] + TAU;
    const middle = (from + to) / 2;
    const [px, py] = polar(geo, middle, (geo.rIn + geo.rOut) / 2);
    const drift = 4 + rng() * 12;
    ctx.save();
    ctx.translate(px + Math.cos(middle) * drift, py + Math.sin(middle) * drift + rng() * 8);
    ctx.rotate((rng() - 0.5) * 0.2);
    ctx.translate(-px, -py);
    ctx.beginPath();
    ctx.moveTo(geo.center, geo.center);
    ctx.arc(geo.center, geo.center, TOKEN_SIZE, from, to);
    ctx.clip();
    drawLayer(ctx, whole);
    ctx.restore();
  });
}
