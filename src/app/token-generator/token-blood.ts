/**
 * Blood on the token: spatters set by hand, and the ones an injury brings by itself.
 * Each is drawn from a seed, so it looks the same in the preview and in every export.
 */

import { TAU, createRng, polar, type CoinGeometry, type TokenStyle } from './token-model';

/** A spatter set by hand. Position and size are relative to the coin, so it stays in place when the coin changes its size. */
export interface BloodSpot {
  /** Offset from the middle of the coin, in units of half the coin's width. */
  x: number;
  y: number;
  /** Radius of the main blot, in the same units. */
  size: number;
}

/** Whether the style has any blood to draw. */
export function hasBlood(style: TokenStyle): boolean {
  return style.bloodSpots.length > 0 || (style.blood && style.injury >= 2);
}

/** Click with the blood tool: removes the spatter under the logical point (x, y), or sets a new one of the given radius. */
export function toggleBloodSpot(style: TokenStyle, geo: CoinGeometry, x: number, y: number, radius: number): TokenStyle {
  const at = { x: (x - geo.center) / geo.half, y: (y - geo.center) / geo.half, size: radius / geo.half };
  const kept = style.bloodSpots.filter((spot) => Math.hypot(spot.x - at.x, spot.y - at.y) > spot.size);
  return { ...style, bloodSpots: kept.length < style.bloodSpots.length ? kept : [...kept, at] };
}

/** Draws all blood of the style onto a cleared layer. */
export function drawBlood(ctx: CanvasRenderingContext2D, geo: CoinGeometry, style: TokenStyle): void {
  for (const spot of style.bloodSpots) {
    // Seeded by its place, so removing one spatter does not reshape the others.
    const rng = createRng(style.seed * 31 + Math.round(spot.x * 1000) * 7 + Math.round(spot.y * 1000) * 13);
    drawSpatter(ctx, rng, geo.center + spot.x * geo.half, geo.center + spot.y * geo.half, spot.size * geo.half);
  }
  if (style.blood && style.injury >= 2) {
    // An injury spatters the ring, more with every stage.
    const rng = createRng(style.seed * 31 + 5);
    const ringWidth = geo.rOut - geo.rIn;
    for (let index = 0; index < (style.injury - 1) * 2; index++) {
      const [x, y] = polar(geo, rng() * TAU, geo.rIn + rng() * ringWidth);
      drawSpatter(ctx, rng, x, y, ringWidth * (0.22 + rng() * 0.22));
    }
  }
}

/**
 * One spatter: an uneven blot with a few spikes, drops flung away from it that get smaller and more
 * stretched the further they fly, thin trails, and drips that have run down.
 */
function drawSpatter(ctx: CanvasRenderingContext2D, rng: () => number, x: number, y: number, radius: number): void {
  const shade = ctx.createRadialGradient(x, y, 0, x, y, radius * 1.2);
  shade.addColorStop(0, '#8f0808');
  shade.addColorStop(0.6, '#6f0303');
  shade.addColorStop(1, '#3d0000');
  ctx.save();
  ctx.globalAlpha = 0.93;
  ctx.fillStyle = shade;

  // The blot: a smooth outline through points at uneven distances, some of them far out.
  const corners = 13;
  const outline = Array.from({ length: corners }, (_, index) => {
    const angle = (index / corners) * TAU + (rng() - 0.5) * 0.3;
    const reach = radius * (0.55 + rng() * 0.4) * (rng() < 0.25 ? 1.35 + rng() * 0.6 : 1);
    return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach];
  });
  ctx.beginPath();
  outline.forEach(([px, py], index) => {
    const [nx, ny] = outline[(index + 1) % corners];
    if (!index) ctx.moveTo((outline[corners - 1][0] + px) / 2, (outline[corners - 1][1] + py) / 2);
    ctx.quadraticCurveTo(px, py, (px + nx) / 2, (py + ny) / 2);
  });
  ctx.fill();

  // Drips that ran down from the blot, each ending in a bead.
  for (let drip = Math.floor(rng() * 3); drip > 0; drip--) {
    const dx = x + (rng() - 0.5) * radius * 1.1;
    const width = radius * (0.08 + rng() * 0.08);
    const length = radius * (0.7 + rng() * 1.5);
    ctx.fillRect(dx - width / 2, y, width, length);
    ctx.beginPath();
    ctx.arc(dx, y + length, width * 0.9, 0, TAU);
    ctx.fill();
  }

  ctx.fillStyle = '#5e0202';
  // Drops flung outwards, and here and there a thin trail back to the blot.
  for (let drop = 10 + Math.floor(rng() * 12); drop > 0; drop--) {
    const angle = rng() * TAU;
    const distance = radius * (1 + rng() ** 2 * 2.2);
    const size = radius * (0.03 + rng() * 0.13) * (1.5 - distance / (radius * 3.4));
    ctx.save();
    ctx.translate(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.ellipse(0, 0, size * (1.3 + rng() * 2.2), size, 0, 0, TAU);
    ctx.fill();
    if (rng() < 0.25) {
      ctx.beginPath();
      ctx.moveTo(0, -size * 0.5);
      ctx.lineTo(-(distance - radius * 0.6), 0);
      ctx.lineTo(0, size * 0.5);
      ctx.fill();
    }
    ctx.restore();
  }

  // Wet: a soft highlight on the blot.
  ctx.fillStyle = 'rgba(255, 190, 190, 0.12)';
  ctx.beginPath();
  ctx.ellipse(x - radius * 0.22, y - radius * 0.26, radius * 0.26, radius * 0.11, -0.6, 0, TAU);
  ctx.fill();
  ctx.restore();
}
