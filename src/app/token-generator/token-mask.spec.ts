import { analyzeFigure, cleanMask, resizeMask, type Mask } from './token-mask';

/** Builds a mask from filled rectangles given as [x, y, width, height]. */
function maskOf(width: number, height: number, rects: number[][]): Mask {
  const data = new Uint8Array(width * height);
  for (const [x, y, w, h] of rects) {
    for (let row = y; row < y + h; row++) data.fill(255, row * width + x, row * width + x + w);
  }
  return { data, width, height };
}

const at = (mask: Mask, x: number, y: number): number => mask.data[y * mask.width + x];

describe('token mask', () => {
  // Head 40 wide, neck 16 wide, shoulders 120 wide; a thin blade next to the head reaches above it.
  const bust = (): number[][] => [
    [80, 30, 40, 50],
    [92, 80, 16, 15],
    [40, 95, 120, 105],
    [170, 5, 5, 100],
  ];

  it('drops stray islands and fills small holes', () => {
    const mask = maskOf(200, 200, [...bust(), [5, 180, 6, 6]]);
    mask.data.fill(0, 150 * 200 + 100, 150 * 200 + 103); // a hole in the body
    cleanMask(mask);
    expect(at(mask, 7, 182)).toBe(0);
    expect(at(mask, 101, 150)).toBe(255);
    expect(at(mask, 100, 120)).toBe(255);
  });

  it('pulls the edge in and lets it fade', () => {
    const mask = cleanMask(maskOf(200, 200, bust()));
    expect(at(mask, 40, 150)).toBeLessThan(128); // was the outermost solid column
    expect(at(mask, 44, 150)).toBe(255);
  });

  it('reads head and type of a bust, ignoring the blade beside the head', () => {
    const figure = analyzeFigure(maskOf(200, 200, bust()))!;
    expect(figure.kind).toBe('portrait');
    expect(figure.head!.top).toBe(30);
    expect(figure.head!.centerX).toBeCloseTo(99.5, 1);
    expect(figure.head!.height).toBeGreaterThan(49);
    expect(figure.head!.height).toBeLessThan(66);
    expect(figure.y).toBe(5); // the bounding box still includes the blade
  });

  it('tells a whole body and a wide creature apart', () => {
    const body = maskOf(200, 400, [
      [90, 10, 20, 24],
      [96, 34, 8, 8],
      [70, 42, 60, 350],
    ]);
    expect(analyzeFigure(body)!.kind).toBe('full');
    expect(analyzeFigure(maskOf(300, 100, [[10, 30, 280, 40]]))!.kind).toBe('wide');
    expect(analyzeFigure(maskOf(50, 50, []))).toBeNull();
  });

  it('resizes a mask', () => {
    const small = resizeMask(maskOf(200, 200, [[0, 0, 100, 200]]), 20, 20);
    expect(at(small, 4, 10)).toBe(255);
    expect(at(small, 15, 10)).toBe(0);
  });
});
