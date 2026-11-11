import { AtlasPlace } from '../models/atlas.models';

/**
 * Folds a name for matching: case, accents, apostrophes and spaces are ignored, so "alanfa" finds
 * "Al'Anfa" and "airula" finds "Airûla". Letters themselves are never guessed at.
 */
export function foldName(name: string): string {
  return name
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Places matching the query: name starts first, then word starts, then anywhere; bigger places first. */
export function searchPlaces(places: readonly AtlasPlace[], query: string, limit = 30): AtlasPlace[] {
  const q = foldName(query);
  if (!q) return [];
  const ranked: Array<{ place: AtlasPlace; rank: number }> = [];
  for (const place of places) {
    const name = foldName(place.name);
    let rank: number;
    if (name.startsWith(q)) rank = 0;
    else if (place.name.split(/[\s\-'’]+/).some((word) => foldName(word).startsWith(q))) rank = 1;
    else if (name.includes(q)) rank = 2;
    else continue;
    ranked.push({ place, rank });
  }
  return ranked
    .sort((a, b) => a.rank - b.rank || SIZE_ORDER.indexOf(a.place.type) - SIZE_ORDER.indexOf(b.place.type) || a.place.name.localeCompare(b.place.name, 'de'))
    .slice(0, limit)
    .map((r) => r.place);
}

const SIZE_ORDER = ['m', 'c', 't', 's', 'v', 'l', 'w'];
