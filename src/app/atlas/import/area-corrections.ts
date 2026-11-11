/**
 * Known misalignments of area layers in the module data. Measured against the painted coastline:
 * every border vertex near a coast was matched to the nearest coast pixel of the map and an affine
 * transform fitted (trimmed ICP). Only layers with a clear, map-wide offset are listed — the others
 * deviate locally by a few pixels in varying directions, which no global transform can fix.
 *
 * These are correction parameters, not map data. Each one is guarded by the vertex count of the
 * file it was measured on, so a fixed module release is never "corrected" a second time.
 */
export interface AreaLayerCorrection {
  /** Total coordinate count of the GeoJSON file the correction was measured on. */
  vertices: number;
  /** Affine transform in map pixels (y down): x' = a·x + b·y + c, y' = d·x + e·y + f. */
  affine: readonly [a: number, b: number, c: number, d: number, e: number, f: number];
}

/** Keyed by GeoJSON file name. */
export const AREA_LAYER_CORRECTIONS: Readonly<Record<string, AreaLayerCorrection>> = {
  // DSA 5 Atlas 8.1.1, realms of the present era: drawn 8 px (north-west) to 13 px (south-east)
  // too far east. Mean distance to the coast drops from 6.8 to 3.5 px, no region keeps an offset.
  'political.geojson.gz': { vertices: 9031, affine: [0.9996, -0.0002, -7.5, -0.0001, 0.9998, 1.2] },
};

/** The correction for a GeoJSON file, if one is known and the file is the one it was measured on. */
export function correctionFor(fileName: string, vertices: number): AreaLayerCorrection['affine'] | null {
  const correction = AREA_LAYER_CORRECTIONS[fileName];
  return correction && correction.vertices === vertices ? correction.affine : null;
}

/** Applies an affine transform to a flat [x0, y0, x1, y1, …] ring in place. */
export function transformRing(ring: number[], [a, b, c, d, e, f]: AreaLayerCorrection['affine']): number[] {
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const x = ring[i];
    const y = ring[i + 1];
    ring[i] = a * x + b * y + c;
    ring[i + 1] = d * x + e * y + f;
  }
  return ring;
}
