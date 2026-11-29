/**
 * Particle effects, generated entirely in code: no image files, no extra download.
 *
 * Every particle is described by where it starts, where it travels and how long it lives, and is a
 * pure function of the time. A still token shows one chosen moment; an animation simply moves the
 * time on. All lifetimes divide `PARTICLE_LOOP`, so an animation repeats without a jump.
 */

import { TAU, TOKEN_SIZE, createRng, polar, type CoinGeometry, type Point } from './token-model';

/** Length of one animation loop in seconds. */
export const PARTICLE_LOOP = 4;

export type Placement = 'behind' | 'silhouette' | 'over' | 'bottom' | 'ring';

export const PLACEMENT_LABELS: Record<Placement, string> = {
  behind: 'Hinter der Figur',
  silhouette: 'An der Silhouette',
  over: 'Über allem',
  bottom: 'Unten',
  ring: 'Am Ring',
};

type Shape = 'glow' | 'flame' | 'ember' | 'smoke' | 'flake' | 'crystal' | 'sparkle' | 'bubble' | 'rune' | 'ray' | 'bolt' | 'leaf' | 'firefly';
/** `rise` and `fall` travel with a sway, `out` leaves the coin, `float` drifts around its place, `stay` barely moves. */
type Motion = 'rise' | 'fall' | 'out' | 'float' | 'stay';

interface Emitter {
  shape: Shape;
  placement: Placement;
  count: number;
  /** Smallest and largest size in logical units. Chosen so the effect still reads on an 80 px token. */
  size: [number, number];
  /** Lifetimes per loop. */
  cycles: number;
  /** Distance travelled during one life, in logical units. */
  travel: number;
  motion: Motion;
  /** Which of the two theme colours the shape uses. */
  color: 0 | 1;
}

interface ParticleTheme {
  label: string;
  colors: [string, string];
  emitters: Emitter[];
}

export const PARTICLE_THEMES = {
  fire: {
    label: 'Feuer',
    colors: ['#ff5a0a', '#ffe08a'],
    emitters: [
      { shape: 'glow', placement: 'behind', count: 5, size: [90, 150], cycles: 1, travel: 30, motion: 'rise', color: 0 },
      { shape: 'flame', placement: 'silhouette', count: 20, size: [34, 86], cycles: 2, travel: 10, motion: 'stay', color: 0 },
      { shape: 'ember', placement: 'silhouette', count: 24, size: [2.5, 6], cycles: 2, travel: 170, motion: 'rise', color: 1 },
    ],
  },
  frost: {
    label: 'Frost',
    colors: ['#8fd4ff', '#ffffff'],
    emitters: [
      { shape: 'glow', placement: 'silhouette', count: 8, size: [36, 64], cycles: 1, travel: 10, motion: 'float', color: 0 },
      { shape: 'crystal', placement: 'silhouette', count: 11, size: [9, 22], cycles: 1, travel: 8, motion: 'out', color: 0 },
      { shape: 'flake', placement: 'over', count: 16, size: [6, 15], cycles: 1, travel: 150, motion: 'fall', color: 1 },
      { shape: 'sparkle', placement: 'over', count: 12, size: [5, 12], cycles: 2, travel: 20, motion: 'float', color: 1 },
    ],
  },
  poison: {
    label: 'Gift',
    colors: ['#63c41f', '#dcff8c'],
    emitters: [
      { shape: 'smoke', placement: 'bottom', count: 11, size: [44, 90], cycles: 1, travel: 46, motion: 'float', color: 0 },
      { shape: 'bubble', placement: 'bottom', count: 15, size: [4, 13], cycles: 2, travel: 100, motion: 'rise', color: 1 },
    ],
  },
  arcane: {
    label: 'Arkan',
    colors: ['#9a6bff', '#f1e7ff'],
    emitters: [
      { shape: 'glow', placement: 'behind', count: 6, size: [90, 150], cycles: 1, travel: 20, motion: 'float', color: 0 },
      { shape: 'rune', placement: 'behind', count: 8, size: [15, 26], cycles: 1, travel: 60, motion: 'rise', color: 1 },
      { shape: 'sparkle', placement: 'behind', count: 22, size: [5, 13], cycles: 2, travel: 40, motion: 'float', color: 1 },
    ],
  },
  holy: {
    label: 'Heilig',
    colors: ['#ffc94a', '#fff6d6'],
    emitters: [
      { shape: 'ray', placement: 'behind', count: 11, size: [14, 34], cycles: 1, travel: 0, motion: 'stay', color: 0 },
      { shape: 'glow', placement: 'behind', count: 3, size: [110, 160], cycles: 1, travel: 10, motion: 'float', color: 0 },
      { shape: 'sparkle', placement: 'behind', count: 18, size: [5, 12], cycles: 2, travel: 90, motion: 'rise', color: 1 },
    ],
  },
  shadow: {
    label: 'Schatten / Untot',
    colors: ['#170d22', '#7d55a8'],
    emitters: [
      { shape: 'smoke', placement: 'silhouette', count: 20, size: [36, 78], cycles: 1, travel: 80, motion: 'rise', color: 0 },
      { shape: 'ember', placement: 'silhouette', count: 10, size: [2.5, 5], cycles: 2, travel: 110, motion: 'rise', color: 1 },
    ],
  },
  lightning: {
    label: 'Blitz',
    colors: ['#5db8ff', '#ffffff'],
    emitters: [
      { shape: 'glow', placement: 'ring', count: 4, size: [40, 64], cycles: 4, travel: 0, motion: 'stay', color: 0 },
      { shape: 'bolt', placement: 'ring', count: 4, size: [2.6, 4], cycles: 4, travel: 0, motion: 'stay', color: 0 },
      { shape: 'ember', placement: 'ring', count: 16, size: [2.5, 4.5], cycles: 4, travel: 60, motion: 'out', color: 1 },
    ],
  },
  nature: {
    label: 'Natur',
    colors: ['#58a02a', '#eaff70'],
    emitters: [
      { shape: 'leaf', placement: 'over', count: 15, size: [11, 21], cycles: 1, travel: 180, motion: 'fall', color: 0 },
      { shape: 'firefly', placement: 'over', count: 11, size: [3, 5.5], cycles: 1, travel: 50, motion: 'float', color: 1 },
    ],
  },
} satisfies Record<string, ParticleTheme>;

export type ParticleThemeId = keyof typeof PARTICLE_THEMES;

/** One effect chosen by the user. Several can be active at once. */
export interface ParticleLayer {
  theme: ParticleThemeId;
  /** 0 few, 1 medium, 2 many. */
  amount: number;
  /** Overrides where the theme places its particles; `null` keeps the theme's own placement. */
  placement: Placement | null;
  /** Overrides the theme colour (`#rrggbb`). */
  color: string | null;
  /** Keeps the effect inside the hole of the coin; nothing of it shows on the ring or beyond. Effects on the ring ignore it. */
  inside: boolean;
  seed: number;
}

/** Where particles may start, taken from the current token. */
export interface ParticleField {
  geo: CoinGeometry;
  /** Points (x, y, x, y, …) on the outline of the figure. */
  outline: number[];
  /** Points covered by the particle brush; when set, particles only start there. */
  area: number[] | null;
}

const AMOUNTS = [0.5, 1, 1.9];

/** Runes as SVG paths in a box of ±5 by ±10. */
const RUNES = [
  'M-3 10V-10L4-4.5L-3 1',
  'M-1 10V-10M-1-2L4.5-7.5M-1-7L4.5-12',
  'M0 10V-10M-4.5-4.5L0-10L4.5-4.5',
  'M-4-10L4 10M4-10L-4 10',
  'M0 10V-10M-4.5-10L0-3.5L4.5-10',
  'M-3.5 10V-10M3.5 10V-10M-3.5-4L3.5 3',
  'M0-10L4.5 0L0 10L-4.5 0Z',
  'M-4 10V-10L4-3V10',
];

/** Blends a `#rrggbb` colour halfway to white, as the lighter companion of a custom colour. */
function lighten(color: string): string {
  const channel = (start: number): string =>
    Math.round((parseInt(color.slice(start, start + 2), 16) + 255) / 2)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** The colour (`#rrggbb`, any alpha it carries is dropped) with an alpha of 0..1. */
function fade(color: string, alpha: number): string {
  return (
    color.slice(0, 7) +
    Math.round(alpha * 255)
      .toString(16)
      .padStart(2, '0')
  );
}

/**
 * Draws the particles that lie behind (`behind = true`) or in front of the figure at `time` seconds,
 * and of those either the ones that are free to go anywhere or the ones kept inside the coin.
 * The context draws in logical units.
 */
export function drawParticles(
  ctx: CanvasRenderingContext2D,
  layers: ParticleLayer[],
  field: ParticleField,
  time: number,
  behind: boolean,
  inside: boolean
): void {
  for (const active of layers) {
    const theme: ParticleTheme = PARTICLE_THEMES[active.theme];
    const colors = active.color ? [active.color, lighten(active.color)] : theme.colors;
    theme.emitters.forEach((emitter, emitterIndex) => {
      const placement = active.placement ?? emitter.placement;
      // What belongs to the ring lies on it, and so under a figure that breaks out over it.
      if ((placement === 'behind' || placement === 'ring') !== behind) return;
      // What belongs to the ring cannot be kept off it.
      if ((active.inside && placement !== 'ring') !== inside) return;
      const rng = createRng(active.seed * 7919 + emitterIndex * 104729);
      const count = Math.round(emitter.count * AMOUNTS[active.amount]);
      for (let i = 0; i < count; i++) {
        const [pick, spread, phase, scale, sway, a, b] = [rng(), rng(), rng(), rng(), rng(), rng(), rng()];
        const age = ((time * emitter.cycles) / PARTICLE_LOOP + phase) % 1;
        const start = startPoint(placement, field, pick, spread);
        const [x, y] = move(emitter, field.geo, start, age, sway);
        ctx.save();
        // Fades in quickly and out slowly; many small particles, few large ones.
        ctx.globalAlpha = Math.min(1, age * 6) * Math.min(1, (1 - age) * 2.5);
        drawShape(ctx, emitter.shape, {
          x,
          y,
          size: emitter.size[0] + scale ** 1.5 * (emitter.size[1] - emitter.size[0]),
          age,
          time,
          a,
          b,
          spin: sway * TAU,
          before: move(emitter, field.geo, start, age - 0.06, sway),
          color: colors[emitter.color],
          light: colors[1],
          geo: field.geo,
          seed: active.seed * 131 + emitterIndex * 31 + i,
        });
        ctx.restore();
      }
    });
  }
}

function startPoint(placement: Placement, field: ParticleField, pick: number, spread: number): Point {
  const { geo, outline, area } = field;
  // A painted area wins over the placement of the theme, except for effects that belong to the ring.
  const points = placement !== 'ring' && area ? area : placement === 'silhouette' ? outline : null;
  if (points?.length) {
    const index = Math.floor(pick * (points.length / 2)) * 2;
    return [points[index] + (spread - 0.5) * 6, points[index + 1]];
  }
  switch (placement) {
    case 'over':
      return [pick * TOKEN_SIZE, spread * TOKEN_SIZE];
    case 'bottom':
      return polar(geo, Math.PI * (0.12 + pick * 0.76), geo.rIn * 0.75 + spread * (geo.rOut - geo.rIn * 0.75));
    case 'ring':
      return polar(geo, pick * TAU, geo.rIn + spread * (geo.rOut - geo.rIn));
    case 'silhouette':
      // No figure known (no cut-out): the inner edge of the ring stands in for the outline.
      return polar(geo, pick * TAU, geo.rIn * (0.9 + spread * 0.1));
    default: {
      // Inside the hole, a little below the middle, so rising particles well up with the figure.
      const [x, y] = polar(geo, pick * TAU, Math.sqrt(spread) * geo.rIn * 0.85);
      return [x, y + geo.rIn * 0.15];
    }
  }
}

function move(emitter: Emitter, geo: CoinGeometry, [x, y]: Point, age: number, sway: number): Point {
  const wave = Math.sin(age * TAU + sway * TAU) * emitter.travel;
  switch (emitter.motion) {
    case 'rise':
      return [x + wave * 0.12, y - emitter.travel * age];
    case 'fall':
      return [x + wave * 0.2, y + emitter.travel * (age - 0.5)];
    case 'out': {
      const distance = Math.hypot(x - geo.center, y - geo.center) || 1;
      return [x + ((x - geo.center) / distance) * emitter.travel * age, y + ((y - geo.center) / distance) * emitter.travel * age];
    }
    case 'float':
      return [x + Math.cos(sway * TAU) * wave * 0.5, y + Math.sin(sway * TAU) * wave * 0.5];
    default:
      return [x, y - emitter.travel * age];
  }
}

interface Particle {
  x: number;
  y: number;
  size: number;
  /** 0..1 over the life of the particle. */
  age: number;
  time: number;
  /** Two random numbers of the particle, for whatever makes it differ from its neighbours. */
  a: number;
  b: number;
  spin: number;
  /** Where it was a moment ago, for anything that trails. */
  before: Point;
  color: string;
  light: string;
  geo: CoinGeometry;
  seed: number;
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string): void {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, fade(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

/** One tongue of a flame, standing on (x, y) and leaning by `lean` at its tip. */
function tongue(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, lean: number, color: string): void {
  const gradient = ctx.createLinearGradient(x, y, x + lean, y - height);
  gradient.addColorStop(0, color);
  gradient.addColorStop(0.55, fade(color, 0.85));
  gradient.addColorStop(1, fade(color, 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(x - width, y);
  ctx.bezierCurveTo(x - width * 1.15, y - height * 0.5, x + lean * 0.5 - width * 0.2, y - height * 0.75, x + lean, y - height);
  ctx.bezierCurveTo(x + lean * 0.5 + width * 0.35, y - height * 0.7, x + width * 1.15, y - height * 0.45, x + width, y);
  ctx.quadraticCurveTo(x, y + width * 0.9, x - width, y);
  ctx.fill();
}

function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, p: Particle): void {
  const { x, y, size, color, light } = p;
  const pulse = 0.5 + 0.5 * Math.sin(p.time * (3 + p.a * 4) + p.b * TAU);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = color;
  switch (shape) {
    case 'glow':
      ctx.globalCompositeOperation = 'lighter';
      // Large glows are a soft haze, small ones a bright point.
      if (size > 20) ctx.globalAlpha *= 0.2 + pulse * 0.1;
      glow(ctx, x, y, size, color);
      break;

    case 'smoke':
      // A puff of three lobes that turns and swells as it ages.
      ctx.globalAlpha *= 0.4;
      for (let lobe = 0; lobe < 3; lobe++) {
        const angle = p.spin + lobe * 2.1 + p.age * 1.6;
        const radius = size * (0.5 + p.age * 0.5) * (0.75 + lobe * 0.12);
        glow(ctx, x + Math.cos(angle) * radius * 0.5, y + Math.sin(angle) * radius * 0.5, radius, color);
      }
      break;

    case 'flame': {
      // Three tongues inside each other, from a dark outer one to a bright core; the tip flickers sideways.
      const flicker = Math.sin(p.time * 8 + p.a * TAU) * 0.6 + Math.sin(p.time * 13 + p.b * TAU) * 0.4;
      const height = size * (0.7 + 0.3 * Math.sin(Math.PI * p.age));
      const width = height * (0.2 + p.b * 0.1);
      const lean = (p.a - 0.5) * height * 0.5 + flicker * width * 0.7;
      const alpha = ctx.globalAlpha;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = alpha * 0.55;
      tongue(ctx, x, y, width, height, lean, color);
      ctx.globalAlpha = alpha;
      tongue(ctx, x, y, width * 0.68, height * 0.7, lean * 0.7, color);
      tongue(ctx, x, y, width * 0.4, height * 0.42, lean * 0.4, light);
      break;
    }

    case 'ember': {
      // A glowing point that trails a short streak behind it.
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= 0.55 + pulse * 0.45;
      const trail = ctx.createLinearGradient(x, y, p.before[0], p.before[1]);
      trail.addColorStop(0, light);
      trail.addColorStop(1, fade(color, 0));
      ctx.strokeStyle = trail;
      ctx.lineWidth = size * 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(...p.before);
      ctx.stroke();
      glow(ctx, x, y, size * 2.4, color);
      break;
    }

    case 'flake': {
      // Six arms with two barbs each.
      ctx.translate(x, y);
      ctx.rotate(p.spin + p.age * 1.5);
      ctx.globalAlpha *= 0.9;
      ctx.lineWidth = Math.max(1, size / 8);
      ctx.beginPath();
      for (let arm = 0; arm < 6; arm++) {
        ctx.rotate(TAU / 6);
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -size);
        for (const at of [0.45, 0.7]) {
          ctx.moveTo(-size * 0.22, -size * (at + 0.18));
          ctx.lineTo(0, -size * at);
          ctx.lineTo(size * 0.22, -size * (at + 0.18));
        }
      }
      ctx.stroke();
      break;
    }

    case 'crystal': {
      // A long six-sided shard, lit from one side.
      ctx.translate(x, y);
      ctx.rotate(p.spin);
      const half = size * (0.26 + p.a * 0.12);
      const outline = (): void => {
        ctx.beginPath();
        ctx.moveTo(0, -size);
        ctx.lineTo(half, -size * 0.5);
        ctx.lineTo(half, size * 0.55);
        ctx.lineTo(0, size);
        ctx.lineTo(-half, size * 0.55);
        ctx.lineTo(-half, -size * 0.5);
        ctx.closePath();
      };
      const shade = ctx.createLinearGradient(-half, 0, half, 0);
      shade.addColorStop(0, light);
      shade.addColorStop(0.5, color);
      shade.addColorStop(0.5, fade(color, 0.75));
      shade.addColorStop(1, fade(color, 0.45));
      outline();
      ctx.fillStyle = shade;
      ctx.fill();
      ctx.strokeStyle = fade(light, 0.9);
      ctx.lineWidth = Math.max(0.8, size / 14);
      ctx.stroke();
      break;
    }

    case 'sparkle': {
      // A four-pointed star that twinkles.
      const reach = size * (0.5 + pulse * 0.5);
      const waist = reach * 0.14;
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= 0.35 + pulse * 0.65;
      glow(ctx, x, y, reach * 0.9, fade(color, 0.6));
      ctx.fillStyle = light;
      ctx.beginPath();
      for (let point = 0; point < 4; point++) {
        const angle = (point * TAU) / 4;
        ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
        ctx.lineTo(x + Math.cos(angle + TAU / 8) * waist, y + Math.sin(angle + TAU / 8) * waist);
      }
      ctx.fill();
      break;
    }

    case 'bubble': {
      // Clear inside, a bright rim, and a highlight where the light hits.
      const rim = ctx.createRadialGradient(x, y, size * 0.45, x, y, size);
      rim.addColorStop(0, fade(color, 0.08));
      rim.addColorStop(0.8, fade(color, 0.45));
      rim.addColorStop(1, fade(light, 0.95));
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(x, y, size, 0, TAU);
      ctx.fill();
      ctx.fillStyle = fade('#ffffff', 0.8);
      ctx.beginPath();
      ctx.ellipse(x - size * 0.38, y - size * 0.4, size * 0.22, size * 0.13, -0.7, 0, TAU);
      ctx.fill();
      break;
    }

    case 'leaf': {
      // Tumbles as it falls: turning in the plane and flipping over its long axis.
      ctx.translate(x, y);
      ctx.rotate(p.spin + p.age * 3);
      ctx.scale(1, Math.max(0.2, Math.abs(Math.cos(p.age * 9 + p.a * TAU))));
      const shade = ctx.createLinearGradient(0, -size * 0.5, 0, size * 0.5);
      shade.addColorStop(0, light);
      shade.addColorStop(0.45, color);
      shade.addColorStop(1, color);
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.moveTo(-size, 0);
      ctx.quadraticCurveTo(-size * 0.1, -size * 0.75, size, 0);
      ctx.quadraticCurveTo(-size * 0.1, size * 0.75, -size, 0);
      ctx.fill();
      ctx.strokeStyle = 'rgba(20, 40, 10, 0.5)';
      ctx.lineWidth = Math.max(0.8, size / 10);
      ctx.beginPath();
      ctx.moveTo(-size, 0);
      ctx.lineTo(size * 0.8, 0);
      ctx.stroke();
      break;
    }

    case 'firefly':
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= 0.25 + pulse * 0.75;
      glow(ctx, x, y, size * 4, fade(color, 0.7));
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x, y, size * 0.6, 0, TAU);
      ctx.fill();
      break;

    case 'rune': {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha *= 0.6 + pulse * 0.4;
      glow(ctx, x, y, size * 1.8, fade(color, 0.45));
      // The halo is measured in canvas pixels, not in logical units.
      ctx.shadowColor = color;
      ctx.shadowBlur = size * 0.5 * ctx.getTransform().a;
      ctx.strokeStyle = light;
      ctx.translate(x, y);
      ctx.scale(size / 10, size / 10);
      ctx.lineWidth = 1.8;
      ctx.stroke(new Path2D(RUNES[Math.floor(p.a * RUNES.length)]));
      break;
    }

    case 'ray': {
      // A beam of light from the middle of the coin that slowly swells and fades.
      const [cx, cy] = [p.geo.center, p.geo.center];
      const length = p.geo.rOut * (1.25 + p.a * 0.45);
      const half = size / 380;
      const gradient = ctx.createRadialGradient(cx, cy, p.geo.rIn * 0.2, cx, cy, length);
      gradient.addColorStop(0, fade(light, 0.75));
      gradient.addColorStop(0.5, fade(color, 0.4));
      gradient.addColorStop(1, fade(color, 0));
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, length, p.spin - half, p.spin + half);
      ctx.fill();
      break;
    }

    case 'bolt': {
      // An arc along the ring with a fork or two. It takes a new shape several times a second, which makes it flicker.
      const rng = createRng(p.seed * 13 + Math.floor(p.time * 9));
      const ringWidth = p.geo.rOut - p.geo.rIn;
      const span = 0.45 + rng() * 0.6;
      const lines: Point[][] = [[]];
      for (let step = 0; step <= 8; step++) {
        const point = polar(p.geo, p.spin + ((step + (rng() - 0.5) * 0.7) / 8) * span, p.geo.rIn + ringWidth * (0.2 + rng() * 0.6));
        lines[0].push(point);
        if (step % 3 === 1) {
          // A fork that leaves the ring.
          const heading = p.spin + (step / 8) * span + (rng() - 0.5) * 1.4;
          const reach = ringWidth * (0.5 + rng() * 0.8);
          const [mx, my] = [point[0] + Math.cos(heading) * reach * 0.5 + (rng() - 0.5) * 10, point[1] + Math.sin(heading) * reach * 0.5 + (rng() - 0.5) * 10];
          lines.push([point, [mx, my], [point[0] + Math.cos(heading) * reach, point[1] + Math.sin(heading) * reach]]);
        }
      }
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'bevel';
      for (const [width, tint] of [
        [size * 3.2, fade(color, 0.3)],
        [size * 1.5, fade(color, 0.75)],
        [size * 0.55, '#ffffff'],
      ] as const) {
        ctx.strokeStyle = tint;
        lines.forEach((line, index) => {
          ctx.lineWidth = index ? width * 0.6 : width;
          ctx.beginPath();
          line.forEach(([px, py], at) => (at ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
          ctx.stroke();
        });
      }
      break;
    }
  }
}
