import { AtlasPlace, PlaceType } from '../models/atlas.models';
import { foldName, searchPlaces } from './place-search';

const place = (id: number, name: string, type: PlaceType = 'v'): AtlasPlace => ({ id, name, type, x: 0, y: 0, searchable: true });

describe('place search', () => {
  it('ignores case, accents, apostrophes and ß', () => {
    expect(foldName("Al'Anfa")).toBe('alanfa');
    expect(foldName('Airûla')).toBe('airula');
    expect(foldName('Großer Fluss')).toBe('grosserfluss');
  });

  it('ranks name starts before word starts before substrings, bigger places first', () => {
    const places = [place(1, 'Neu-Gareth'), place(2, 'Garetheim', 's'), place(3, 'Gareth', 'm'), place(4, 'Vorgareth')];
    expect(searchPlaces(places, 'gareth').map((p) => p.name)).toEqual(['Gareth', 'Garetheim', 'Neu-Gareth', 'Vorgareth']);
  });

  it('returns nothing for an empty query and honours the limit', () => {
    const places = Array.from({ length: 50 }, (_, i) => place(i, `Ort ${i}`));
    expect(searchPlaces(places, ' ')).toEqual([]);
    expect(searchPlaces(places, 'ort', 10).length).toBe(10);
  });
});
