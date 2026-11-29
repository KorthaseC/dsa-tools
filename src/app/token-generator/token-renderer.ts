/**
 * Draws the token. The figure is in the stack twice: inside the hole behind the ring, and once more
 * in front of it, limited to the front mask. Every effect hooks into this order (bottom to top):
 *
 *  1. picture, pale            editor only, shows what could still be brought to the front
 *  2. hole                     backdrop and picture, a disc that reaches under the ring
 *  3. ring                     coin with cracks, break-outs and splinters
 *  4. particles behind         aura that wells up with the figure, and whatever lies on the ring
 *  5. shadow                   of the front figure, on the ring only
 *  6. front figure             picture limited to the front mask
 *  7. blood                    on whatever of the token is there, never in the air
 *  8. particles in front       silhouette, bottom, over everything
 *
 * Hole, ring, figure and blood only change when the scene does. They are kept between frames, so an
 * animation merely redraws the particles.
 */

import { drawBlood, hasBlood } from './token-blood';
import { INJURY_STAGES, applyTone, drawRing, findBreaks, type RingBreak } from './token-damage';
import { buildFront, composeFront, frontOutline, particleArea } from './token-front';
import { TAU, TOKEN_SIZE, coinGeometry, drawInPicture, drawLayer, layer, type TokenScene } from './token-model';
import { drawParticles } from './token-particles';

export interface RenderOptions {
  /** Editor view: also shows the rest of the picture, pale. */
  editor?: boolean;
  /** Tints what lies in front. */
  tint?: boolean;
  /** Shows the area painted with the particle brush. */
  area?: boolean;
  /** Animation time in seconds; a still token shows `style.moment`. */
  time?: number;
}

/** How far the picture reaches under the ring, as a share of its outer radius: nowhere beyond the coin. */
const UNDER_RING = 0.96;
const TINT = 'rgba(40, 190, 255, 0.35)';
const AREA_TINT = 'rgba(255, 210, 60, 0.4)';

/** Per canvas size: what the kept layers were built from. */
const built = new Map<number, { key: string; source: TokenScene['source']; coin: TokenScene['coin'] }>();

/** Renders the scene onto a square canvas of `size` pixels. Returns where the ring is broken, which the break tool needs. */
export function renderToken(ctx: CanvasRenderingContext2D, size: number, scene: TokenScene, options: RenderOptions = {}): RingBreak[] {
  const { source, coin, layout, style } = scene;
  const geo = coinGeometry(style.room);
  const stage = INJURY_STAGES[style.injury];
  const front = source ? buildFront(scene) : null;
  const breaks = findBreaks(front, geo, style);
  const field = { geo, outline: front && style.particles.length ? frontOutline(front) : [], area: particleArea(scene) };
  const time = options.time ?? style.moment;

  const key = JSON.stringify([layout, { ...style, particles: null, moment: 0 }, !!options.tint, source?.paint.revision, source?.mask?.width]);
  const last = built.get(size);
  const keep = last?.key === key && last.source === source && last.coin === coin;
  built.set(size, { key, source, coin });
  const hole = layer('hole', size, false, keep);
  const ring = layer('ring', size, false, keep);
  const figure = layer('figure', size, false, keep);
  const blood = layer('blood', size, false, keep);

  if (!keep && source) {
    hole.save();
    hole.beginPath();
    // The picture runs on under the ring, so a broken ring shows it and not a hole in the token.
    hole.arc(geo.center, geo.center, geo.rOut * UNDER_RING, 0, TAU);
    hole.clip();
    // Seen where the picture is transparent or does not reach.
    const backdrop = hole.createRadialGradient(geo.center, geo.center, 0, geo.center, geo.center, geo.rOut);
    backdrop.addColorStop(0, '#4a3a2a');
    backdrop.addColorStop(1, '#17110b');
    hole.fillStyle = backdrop;
    hole.fillRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
    drawInPicture(hole, scene, source.image);
    hole.restore();
    applyTone(hole, stage.figure);
  }
  if (!keep && coin) {
    drawRing(ring, coin, geo, style, breaks);
    applyTone(ring, stage.ring);
  }
  if (!keep && source && front) {
    composeFront(figure, scene, front.auto);
    figure.globalCompositeOperation = 'source-in';
    drawInPicture(figure, scene, source.image);
    figure.globalCompositeOperation = 'source-over';
    applyTone(figure, stage.figure);
    if (options.tint) {
      figure.globalCompositeOperation = 'source-atop';
      figure.fillStyle = TINT;
      figure.fillRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
    }
  }

  if (!keep && hasBlood(style)) {
    drawBlood(blood, geo, style);
    const solid = layer('solid', size);
    for (const part of [hole, ring, figure]) drawLayer(solid, part);
    blood.globalCompositeOperation = 'destination-in';
    drawLayer(blood, solid);
  }

  // Particles behind or in front of the figure. Effects that are to stay inside the coin are cut off
  // exactly where the ring begins, by taking the coin itself away from them.
  const particles = (behind: boolean): void => {
    drawParticles(ctx, style.particles, field, time, behind, false);
    if (coin && style.particles.some((entry) => entry.inside)) {
      const inside = layer('inside', size);
      drawParticles(inside, style.particles, field, time, behind, true);
      inside.globalCompositeOperation = 'destination-out';
      inside.drawImage(coin, geo.center - geo.half, geo.center - geo.half, geo.half * 2, geo.half * 2);
      inside.globalCompositeOperation = 'destination-in';
      inside.beginPath();
      inside.arc(geo.center, geo.center, geo.rOut * UNDER_RING, 0, TAU);
      inside.fill();
      drawLayer(ctx, inside);
    }
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.setTransform(size / TOKEN_SIZE, 0, 0, size / TOKEN_SIZE, 0, 0);
  if (source && options.editor) {
    ctx.globalAlpha = 0.28;
    drawInPicture(ctx, scene, source.image);
    ctx.globalAlpha = 1;
  }
  drawLayer(ctx, hole);
  drawLayer(ctx, ring);
  particles(true);
  if (style.shadow) {
    // The shadow only falls on the ring; inside the hole the figure stands in its own picture.
    ctx.save();
    ctx.beginPath();
    ctx.arc(geo.center, geo.center, geo.rOut, 0, TAU);
    ctx.arc(geo.center, geo.center, geo.rIn, 0, TAU, true);
    ctx.clip();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = (size / TOKEN_SIZE) * 9;
    ctx.shadowOffsetY = (size / TOKEN_SIZE) * 4;
    drawLayer(ctx, figure);
    ctx.restore();
  }
  drawLayer(ctx, figure);
  drawLayer(ctx, blood);
  particles(false);

  if (source && options.area) {
    const area = layer('area', size);
    drawInPicture(area, scene, source.paint.particles);
    area.globalCompositeOperation = 'source-in';
    area.fillStyle = AREA_TINT;
    area.fillRect(0, 0, TOKEN_SIZE, TOKEN_SIZE);
    drawLayer(ctx, area);
  }
  return breaks;
}
