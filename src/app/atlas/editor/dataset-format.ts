import type { AtlasDataset } from '../models/atlas.models';

/** Keyed collections written with one entry per line. */
const KEYED = new Set(['connections', 'polylines']);

/**
 * Writes a dataset the way the shipped `assets/atlas/kartenpaket/dataset.json` is laid out: one
 * place, junction, connection list or polyline per line. That keeps the file readable and gives
 * line-wise git diffs, at about 3 % more bytes than the minified form.
 */
export function formatDataset(dataset: AtlasDataset): string {
  const lines = Object.entries(dataset).map(([key, value]) => {
    if (Array.isArray(value) && value.length) {
      return `  ${compact(key)}: [\n${value.map((entry) => `    ${compact(entry)}`).join(',\n')}\n  ]`;
    }
    if (KEYED.has(key) && Object.keys(value).length) {
      const entries = Object.entries(value as Record<string, unknown>).map(([k, v]) => `    ${compact(k)}: ${compact(v)}`);
      return `  ${compact(key)}: {\n${entries.join(',\n')}\n  }`;
    }
    return `  ${compact(key)}: ${compact(value)}`;
  });
  return `{\n${lines.join(',\n')}\n}\n`;
}

function compact(value: unknown): string {
  return JSON.stringify(value);
}
