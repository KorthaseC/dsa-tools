import { AtlasDataset } from '../models/atlas.models';
import { formatDataset } from './dataset-format';

/** Synthetic data — never real atlas data. */
function dataset(): AtlasDataset {
  return {
    formatVersion: 1,
    sourceVersion: 'test',
    map: { width: 10, height: 20 },
    places: [
      { id: 1, name: 'Ästadt', x: 1.5, y: 2, type: 'c', searchable: true },
      { id: 2, name: 'Bdorf', x: 3, y: 4, type: 's', searchable: true },
    ],
    junctions: [{ id: 100000, x: 5, y: 6 }],
    connections: {
      '1': [{ to: 2, polyline: 1, length: 2.8, way: 'l' }],
      '2': [{ to: 1, polyline: 1, length: 2.8, way: 'l' }],
    },
    polylines: { '1': [1.5, 2, 3, 4] },
    eras: [],
    areaLayers: [],
  };
}

describe('formatDataset', () => {
  it('writes one entry per line, everything else compact', () => {
    expect(formatDataset(dataset())).toBe(
      [
        '{',
        '  "formatVersion": 1,',
        '  "sourceVersion": "test",',
        '  "map": {"width":10,"height":20},',
        '  "places": [',
        '    {"id":1,"name":"Ästadt","x":1.5,"y":2,"type":"c","searchable":true},',
        '    {"id":2,"name":"Bdorf","x":3,"y":4,"type":"s","searchable":true}',
        '  ],',
        '  "junctions": [',
        '    {"id":100000,"x":5,"y":6}',
        '  ],',
        '  "connections": {',
        '    "1": [{"to":2,"polyline":1,"length":2.8,"way":"l"}],',
        '    "2": [{"to":1,"polyline":1,"length":2.8,"way":"l"}]',
        '  },',
        '  "polylines": {',
        '    "1": [1.5,2,3,4]',
        '  },',
        '  "eras": [],',
        '  "areaLayers": []',
        '}',
        '',
      ].join('\n')
    );
  });

  it('round-trips without loss', () => {
    expect(JSON.parse(formatDataset(dataset()))).toEqual(dataset());
  });

  it('is stable: formatting its own output again changes nothing', () => {
    const once = formatDataset(dataset());
    expect(formatDataset(JSON.parse(once))).toBe(once);
  });
});
