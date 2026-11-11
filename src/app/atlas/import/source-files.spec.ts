import { strToU8, zipSync } from 'fflate';
import { collectFromFolder, collectFromZip, relativeModulePath } from './source-files';

describe('relativeModulePath', () => {
  it('finds the module-relative path whatever the root folder is called', () => {
    expect(relativeModulePath('dsa5-atlas/modules/data/nodes.json')).toBe('modules/data/nodes.json');
    expect(relativeModulePath('Data\\modules\\dsa5-atlas-8.1.1\\modules\\data\\edges.json')).toBe('modules/data/edges.json');
    expect(relativeModulePath('module.json')).toBe('module.json');
    expect(relativeModulePath('x/icons/maps/aventurien_steffenbrand_part_3.webp')).toBe('icons/maps/aventurien_steffenbrand_part_3.webp');
    expect(relativeModulePath('lite/tiles/base/-3/1/2.webp')).toBe('tiles/base/-3/1/2.webp');
  });

  it('rejects ballast', () => {
    expect(relativeModulePath('dsa5-atlas/icons/sounds/wind/storm.ogg')).toBeNull();
    expect(relativeModulePath('dsa5-atlas/icons/maps/aventurien_steffenbrand_lowres.webp')).toBeNull();
    expect(relativeModulePath('dsa5-atlas/packs/atlasmaps/000115.ldb')).toBeNull();
    expect(relativeModulePath('dsa5-atlas/lang/en.json')).toBeNull();
  });
});

describe('collectFromFolder', () => {
  it('keeps only the needed files, keyed by relative path', () => {
    const files = collectFromFolder([
      { path: 'dsa5-atlas/module.json', file: new Blob(['{}']) },
      { path: 'dsa5-atlas/icons/sounds/rain.ogg', file: new Blob(['x']) },
    ]);
    expect([...files.keys()]).toEqual(['module.json']);
  });
});

describe('collectFromZip', () => {
  it('inflates the needed entries and skips the rest', async () => {
    const zip = zipSync({
      'dsa5-atlas/module.json': strToU8('{"id":"dsa5-atlas"}'),
      'dsa5-atlas/modules/data/nodes.json': [strToU8('{"a":1}'), { level: 0 }], // stored, not deflated
      'dsa5-atlas/icons/sounds/huge.ogg': strToU8('x'.repeat(10_000)),
    });
    const fractions: number[] = [];

    const files = await collectFromZip(new Blob([zip as BlobPart]), (f) => fractions.push(f));

    expect([...files.keys()].sort()).toEqual(['module.json', 'modules/data/nodes.json']);
    expect(await files.get('module.json')!.text()).toBe('{"id":"dsa5-atlas"}');
    expect(await files.get('modules/data/nodes.json')!.text()).toBe('{"a":1}');
    expect(fractions[fractions.length - 1]).toBe(1);
  });
});
