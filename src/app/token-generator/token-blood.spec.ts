import { hasBlood, toggleBloodSpot } from './token-blood';
import { DEFAULT_TOKEN_STYLE, coinGeometry, type TokenStyle } from './token-model';

describe('token blood', () => {
  const geo = coinGeometry(1);
  const style = (changes: Partial<TokenStyle> = {}): TokenStyle => ({ ...DEFAULT_TOKEN_STYLE, room: 1, ...changes });

  it('sets a spatter relative to the coin, so it keeps its place when the coin changes size', () => {
    const placed = toggleBloodSpot(style(), geo, geo.center + geo.half * 0.5, geo.center, geo.half * 0.1);
    expect(placed.bloodSpots.length).toBe(1);
    expect(placed.bloodSpots[0].x).toBeCloseTo(0.5, 6);
    expect(placed.bloodSpots[0].y).toBeCloseTo(0, 6);
    expect(placed.bloodSpots[0].size).toBeCloseTo(0.1, 6);
  });

  it('removes the spatter that is clicked again and leaves the others', () => {
    let current = toggleBloodSpot(style(), geo, 200, 200, 20);
    current = toggleBloodSpot(current, geo, 320, 300, 20);
    expect(current.bloodSpots.length).toBe(2);
    current = toggleBloodSpot(current, geo, 205, 195, 20);
    expect(current.bloodSpots.length).toBe(1);
    expect(current.bloodSpots[0].x).toBeCloseTo((320 - geo.center) / geo.half, 6);
  });

  it('knows whether there is blood at all', () => {
    expect(hasBlood(style())).toBeFalse();
    expect(hasBlood(style({ blood: true, injury: 1 }))).toBeFalse(); // an injury only bleeds from stage 2
    expect(hasBlood(style({ blood: true, injury: 2 }))).toBeTrue();
    expect(hasBlood(style({ bloodSpots: [{ x: 0, y: 0, size: 0.1 }] }))).toBeTrue();
  });
});
