import { TokenBrush } from './token-brush';
import { findBreaks, toggleBreak } from './token-damage';
import { frameFigure, rescaleLayout } from './token-framing';
import { buildFront, isFront } from './token-front';
import { analyzeFigure, type Mask } from './token-mask';
import { DEFAULT_TOKEN_STYLE, TOKEN_SIZE, coinGeometry, createCanvas, createRng, maskToCanvas, type TokenScene, type TokenStyle } from './token-model';

/** A 100 × 100 picture stretched over the whole token, with a figure made of [x, y, width, height] bars. */
function sceneOf(bars: number[][], style: Partial<TokenStyle> = {}): TokenScene {
  const mask: Mask = { data: new Uint8Array(100 * 100), width: 100, height: 100 };
  for (const [x, y, w, h] of bars) {
    for (let row = y; row < y + h; row++) mask.data.fill(255, row * 100 + x, row * 100 + x + w);
  }
  const source = {
    image: createCanvas(100),
    width: 100,
    height: 100,
    mask,
    maskCanvas: maskToCanvas(mask),
    figure: analyzeFigure(mask),
    paint: new TokenBrush(100, 100),
  };
  return { source, coin: null, layout: { x: 0, y: 0, scale: TOKEN_SIZE / 100 }, style: { ...DEFAULT_TOKEN_STYLE, room: 1, popOut: true, ...style } };
}

describe('token front', () => {
  const centre = TOKEN_SIZE / 2;
  const geo = coinGeometry(1);
  const onRing = (geo.rIn + geo.rOut) / 2;
  // A pillar through the middle of the coin, from the top edge to the bottom edge of the token.
  const pillar = [[40, 0, 20, 100]];

  it('keeps what leaves the hole at the top in front and sends the bottom behind the ring', () => {
    const front = buildFront(sceneOf(pillar));
    expect(isFront(front, centre, centre)).toBeTrue();
    expect(isFront(front, centre, centre - onRing)).toBeTrue();
    expect(isFront(front, centre, 20)).toBeTrue();
    expect(isFront(front, centre, centre + onRing)).toBeFalse();
    expect(isFront(front, centre, TOKEN_SIZE - 20)).toBeFalse();
    expect(isFront(front, 20, centre)).toBeFalse(); // no figure there
  });

  it('keeps a limb in one piece: it follows the place where it leaves the hole', () => {
    // An arm leaves the hole to the right and then hangs down outside the coin, into the lower half.
    const front = buildFront(
      sceneOf([
        [45, 45, 50, 6],
        [89, 45, 6, 45],
      ])
    );
    expect(isFront(front, 470, 440)).toBeTrue();
  });

  it('stays inside the frame without pop-out', () => {
    const front = buildFront(sceneOf(pillar, { popOut: false }));
    expect(isFront(front, centre, centre)).toBeTrue();
    expect(isFront(front, centre, centre - onRing)).toBeFalse();
  });

  it('lets brush corrections win over the automatic rule, in both directions', () => {
    const scene = sceneOf(pillar);
    const brush = scene.source!.paint as TokenBrush;
    // Picture coordinates of the places where the pillar crosses the ring, at the top and at the bottom.
    const toPicture = 100 / TOKEN_SIZE;
    brush.begin('back');
    brush.lineTo(50, (centre - onRing) * toPicture, 8);
    brush.end();
    brush.begin('front');
    brush.lineTo(50, (centre + onRing) * toPicture, 8);
    brush.end();
    let front = buildFront(scene);
    expect(isFront(front, centre, centre - onRing)).toBeFalse();
    expect(isFront(front, centre, centre + onRing)).toBeTrue();

    brush.undo();
    brush.undo();
    front = buildFront(scene);
    expect(isFront(front, centre, centre - onRing)).toBeTrue();
    expect(isFront(front, centre, centre + onRing)).toBeFalse();
  });

  it('finds one break per place where the figure goes through the ring', () => {
    const scene = sceneOf(
      [
        [40, 0, 20, 60],
        [50, 45, 50, 8],
      ],
      { shatter: 1 }
    );
    const breaks = findBreaks(buildFront(scene), geo, scene.style);
    expect(breaks.length).toBe(2);
    expect(breaks.map((entry) => Math.round((entry.angle / Math.PI) * 2) % 4).sort()).toEqual([0, 3]); // right and top
    expect(findBreaks(buildFront(scene), geo, { ...scene.style, shatter: 0 })).toEqual([]);
  });

  it('sets and removes breaks by hand', () => {
    const scene = sceneOf(pillar, { shatter: 1 });
    const detected = findBreaks(buildFront(scene), geo, scene.style);
    expect(detected.length).toBe(1);

    const withExtra = toggleBreak(scene.style, detected, Math.PI);
    expect(withExtra.extraBreaks).toEqual([Math.PI]);
    const both = findBreaks(buildFront(scene), geo, withExtra);
    expect(both.length).toBe(2);
    expect(toggleBreak(withExtra, both, Math.PI + 0.05).extraBreaks).toEqual([]);

    const removed = toggleBreak(scene.style, detected, detected[0].angle);
    expect(findBreaks(buildFront(scene), geo, removed)).toEqual([]);
    expect(toggleBreak(removed, [], detected[0].angle).removedBreaks).toEqual([]);
  });

  it('frames the head and keeps the picture aligned when the coin changes size', () => {
    const scene = sceneOf([
      [42, 20, 16, 20],
      [47, 40, 6, 6],
      [20, 46, 60, 54],
    ]);
    const framing = frameFigure(scene.source!, 1);
    const headTop = framing.layout.y + 20 * framing.layout.scale;
    expect(framing.popOut).toBeTrue();
    expect(headTop).toBeLessThan(centre - coinGeometry(framing.room).rOut); // the head breaks out at the top
    expect(framing.layout.x + 49.5 * framing.layout.scale).toBeCloseTo(centre, 0);

    const back = rescaleLayout(rescaleLayout(framing.layout, 1, 2), 2, 1);
    expect(back.scale).toBeCloseTo(framing.layout.scale, 6);
    expect(back.x).toBeCloseTo(framing.layout.x, 6);
  });

  it('repeats the same random sequence for the same seed', () => {
    const [a, b, c] = [createRng(7), createRng(7), createRng(8)];
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect([c(), c(), c()]).not.toEqual(first);
  });
});
