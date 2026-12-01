import { TokenBrush } from './token-brush';
import { createCanvas } from './token-model';

describe('TokenBrush', () => {
  const alphaAt = (canvas: HTMLCanvasElement, x: number, y: number): number => canvas.getContext('2d')!.getImageData(x, y, 1, 1).data[3];

  /** A clip that lets half of every stroke through, like the soft edge of a figure. */
  const softClip = (): HTMLCanvasElement => {
    const clip = createCanvas(64);
    const ctx = clip.getContext('2d')!;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(0, 0, 64, 64);
    return clip;
  };

  it('paints one layer and takes the same place off the other', () => {
    const brush = new TokenBrush(64, 64);
    brush.begin('back');
    brush.lineTo(32, 32, 20);
    brush.end();
    expect(alphaAt(brush.back, 32, 32)).toBe(255);

    brush.begin('front');
    brush.lineTo(32, 32, 20);
    brush.end();
    expect(alphaAt(brush.front, 32, 32)).toBe(255);
    expect(alphaAt(brush.back, 32, 32)).toBe(0);
  });

  it('limits what it paints to the clip, but takes away with the whole dab', () => {
    // Otherwise the soft edge of a figure would stay behind as a faint outline.
    const brush = new TokenBrush(64, 64);
    brush.begin('back');
    brush.lineTo(32, 32, 20);
    brush.end();

    brush.begin('front', false, softClip());
    brush.lineTo(32, 32, 20);
    brush.end();
    expect(alphaAt(brush.front, 32, 32)).toBeGreaterThan(120);
    expect(alphaAt(brush.front, 32, 32)).toBeLessThan(135);
    expect(alphaAt(brush.back, 32, 32)).toBe(0);
  });

  it('erases both layers completely, whatever the clip', () => {
    const brush = new TokenBrush(64, 64);
    brush.begin('front');
    brush.lineTo(32, 32, 20);
    brush.end();
    brush.begin('front', true, softClip());
    brush.lineTo(32, 32, 20);
    brush.end();
    expect(alphaAt(brush.front, 32, 32)).toBe(0);
  });

  it('undoes and redoes stroke by stroke', () => {
    const brush = new TokenBrush(64, 64);
    brush.begin('front');
    brush.lineTo(20, 20, 10);
    brush.end();
    brush.begin('front');
    brush.lineTo(44, 44, 10);
    brush.end();
    expect(brush.strokes).toBe(2);

    brush.undo();
    expect(alphaAt(brush.front, 44, 44)).toBe(0);
    expect(alphaAt(brush.front, 20, 20)).toBe(255);
    brush.redo();
    expect(alphaAt(brush.front, 44, 44)).toBe(255);
  });

  it('takes back what a cancelled stroke painted and leaves the history alone', () => {
    const brush = new TokenBrush(64, 64);
    brush.begin('front');
    brush.lineTo(20, 20, 10);
    brush.end();
    brush.begin('back');
    brush.lineTo(20, 20, 10);
    brush.cancel();
    expect(alphaAt(brush.front, 20, 20)).toBe(255);
    expect(alphaAt(brush.back, 20, 20)).toBe(0);
    expect(brush.strokes).toBe(1);
  });

  it('fades a soft dab out towards its edge, where a hard one is still solid', () => {
    const hard = new TokenBrush(64, 64);
    hard.begin('front');
    hard.lineTo(32, 32, 20);
    hard.end();
    const soft = new TokenBrush(64, 64);
    soft.begin('front', false, null, 'soft');
    soft.lineTo(32, 32, 20);
    soft.end();
    expect(alphaAt(hard.front, 32, 32)).toBe(255);
    expect(alphaAt(soft.front, 32, 32)).toBeGreaterThan(240);
    expect(alphaAt(hard.front, 47, 32)).toBe(255);
    expect(alphaAt(soft.front, 47, 32)).toBeLessThan(80);
  });

  describe('fill', () => {
    /** Paints an arc around the middle of a 64 × 64 brush: the whole circle by default, which encloses the middle. */
    const outline = (brush: TokenBrush, from = 0, to = 2 * Math.PI): void => {
      brush.begin('front');
      for (let step = 0; step <= 48; step++) {
        const angle = from + ((to - from) * step) / 48;
        brush.lineTo(32 + 20 * Math.cos(angle), 32 + 20 * Math.sin(angle), 3);
      }
      brush.end();
    };

    it('fills what a closed outline encloses, and nothing outside it, as one step', () => {
      const brush = new TokenBrush(64, 64);
      outline(brush);
      expect(brush.fill('front', 32, 32)).toBe('filled');
      expect(alphaAt(brush.front, 32, 32)).toBe(255);
      expect(alphaAt(brush.front, 20, 32)).toBe(255);
      expect(alphaAt(brush.front, 3, 3)).toBe(0);
      expect(brush.strokes).toBe(2);

      brush.undo();
      expect(alphaAt(brush.front, 32, 32)).toBe(0);
      expect(alphaAt(brush.front, 52, 32)).toBe(255);
    });

    it('changes nothing when the outline has a gap, and says so', () => {
      const brush = new TokenBrush(64, 64);
      outline(brush, 0.5, 2 * Math.PI - 0.5);
      expect(brush.fill('front', 32, 32)).toBe('open');
      expect(alphaAt(brush.front, 32, 32)).toBe(0);
      expect(brush.strokes).toBe(1);
    });

    it('does nothing on the outline itself or off the picture', () => {
      const brush = new TokenBrush(64, 64);
      outline(brush);
      expect(brush.fill('front', 52, 32)).toBe('nothing');
      expect(brush.fill('front', -5, 32)).toBe('nothing');
      expect(brush.strokes).toBe(1);
    });

    it('takes the filled area off the other layer, like a stroke', () => {
      const brush = new TokenBrush(64, 64);
      brush.begin('back');
      brush.lineTo(32, 32, 5);
      brush.end();
      outline(brush);
      brush.fill('front', 32, 32);
      expect(alphaAt(brush.back, 32, 32)).toBe(0);
    });

    it('lets the edge of the clip close an outline that only goes round on the figure', () => {
      // The left half is the "figure": the arc around it only has to meet the background.
      const brush = new TokenBrush(64, 64);
      const figure = createCanvas(64);
      figure.getContext('2d')!.fillRect(0, 0, 33, 64);
      outline(brush, Math.PI / 2, 1.5 * Math.PI);
      expect(brush.fill('front', 25, 32)).toBe('open');
      expect(brush.fill('front', 25, 32, figure)).toBe('filled');
      expect(alphaAt(brush.front, 25, 32)).toBe(255);
      expect(alphaAt(brush.front, 45, 32)).toBe(0);
    });
  });

  it('keeps the stroke before a cancelled one that missed the layer', () => {
    // A pinch whose first finger landed beside the picture used to undo the stroke before it.
    const brush = new TokenBrush(64, 64);
    brush.begin('front');
    brush.lineTo(20, 20, 10);
    brush.end();
    brush.begin('front');
    brush.lineTo(400, 400, 10);
    brush.cancel();
    expect(alphaAt(brush.front, 20, 20)).toBe(255);

    brush.undo();
    expect(alphaAt(brush.front, 20, 20)).toBe(0);
    brush.redo();
    expect(alphaAt(brush.front, 20, 20)).toBe(255);
  });
});
