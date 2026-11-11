import { leafletApi } from './base-map';

describe('leafletApi', () => {
  // Stand-ins for the Leaflet namespace; only the shape matters.
  const api = { latLngBounds: () => null, map: () => null };

  it('takes the API from the module itself (dev server)', () => {
    expect(leafletApi(api) as unknown).toBe(api);
  });

  it('takes the API from `default` (production build)', () => {
    expect(leafletApi({ default: api }) as unknown).toBe(api);
  });
});
