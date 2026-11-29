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
