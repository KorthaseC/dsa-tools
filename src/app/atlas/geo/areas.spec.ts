import { AtlasDataset } from '../models/atlas.models';
import { areasAt, polygonContains } from './areas';

const square = (x: number, y: number, size: number) => [x, y, x + size, y, x + size, y + size, x, y + size, x, y];

describe('polygonContains', () => {
  it('respects holes', () => {
    const donut = [square(0, 0, 10), square(4, 4, 2)];
    expect(polygonContains(donut, { x: 1, y: 1 })).toBeTrue();
    expect(polygonContains(donut, { x: 5, y: 5 })).toBeFalse();
    expect(polygonContains(donut, { x: 11, y: 5 })).toBeFalse();
  });
});

describe('areasAt', () => {
  const dataset = {
    areaLayers: [
      { id: 'landscape:regions', kind: 'region', era: null, areas: [{ key: 'nord', label: 'Der Norden', polygons: [[square(0, 0, 100)]] }] },
      { id: 'old:political', kind: 'political', era: 'old', areas: [{ key: 'altreich', label: 'Altreich', polygons: [[square(0, 0, 50)]] }] },
      {
        id: 'now:political',
        kind: 'political',
        era: 'now',
        areas: [
          { key: 'west', label: 'Westreich', polygons: [[square(0, 0, 20)], [square(60, 60, 10)]] },
          { key: 'ost', label: 'Ostreich', polygons: [[square(20, 0, 20)]] },
        ],
      },
      { id: 'now:provinz', kind: 'provinz', era: 'now', areas: [{ key: 'mark', label: 'Westmark', polygons: [[square(0, 0, 10)]] }] },
    ],
  } as unknown as AtlasDataset;

  it('lists the areas of the chosen era, largest unit first, plus timeless landscapes', () => {
    expect(areasAt(dataset, { x: 5, y: 5 }, 'now')).toEqual([
      { kind: 'political', label: 'Westreich' },
      { kind: 'provinz', label: 'Westmark' },
      { kind: 'region', label: 'Der Norden' },
    ]);
    expect(areasAt(dataset, { x: 5, y: 5 }, 'old').map((h) => h.label)).toEqual(['Altreich', 'Der Norden']);
  });

  it('finds an area through any of its polygons', () => {
    expect(areasAt(dataset, { x: 65, y: 65 }, 'now').map((h) => h.label)).toEqual(['Westreich', 'Der Norden']);
  });
});
