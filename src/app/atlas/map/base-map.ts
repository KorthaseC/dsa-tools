import type * as Leaflet from 'leaflet';
import { KARTENPAKET_PATH, KARTENPAKET_TILES } from '../atlas-state.service';
import { AtlasMeta, TileLayerInfo } from '../models/atlas.models';

/**
 * The map frame shared by the route planner and the dataset editor: Leaflet loading, the pixel
 * CRS, tile layer options, the backdrop against tile seams, the Meilen scale and the Kartenpaket
 * licence corner. Everything that knows about routes, selections or editing stays with its user.
 */

type L = typeof Leaflet;

export type TileSource = (z: number, x: number, y: number) => Promise<Blob | undefined>;

/**
 * Leaflet touches `window` when its module evaluates, so it is only ever imported in the browser.
 * Its stylesheet is loaded alongside, so the panes are laid out correctly from the start.
 */
export async function loadLeaflet(): Promise<L> {
  const [module] = await Promise.all([import('leaflet'), loadLeafletCss()]);
  return leafletApi(module);
}

/**
 * Leaflet 1.9 ships only as CommonJS/UMD. A dynamic import of it yields an interop wrapper that
 * differs by bundler: the dev server puts the API on the module itself, the production build puts
 * it under `default`. Take it from wherever it is.
 */
export function leafletApi(module: unknown): L {
  const api = module as L & { default?: L };
  return typeof api.latLngBounds === 'function' ? api : api.default!;
}

/**
 * A map whose LatLng is simply (y, x) in map pixels at zoom 0, y pointing down, fitted to the whole
 * map. Zoom 0 is native resolution; up to 2 the tiles are scaled up.
 */
export function createAtlasMap(L: L, host: HTMLElement, meta: AtlasMeta): { map: Leaflet.Map; bounds: Leaflet.LatLngBounds } {
  const bounds = L.latLngBounds([0, 0], [meta.map.height, meta.map.width]);
  const crs = L.extend({}, L.CRS.Simple, { transformation: new L.Transformation(1, 0, 1, 0) }) as Leaflet.CRS;
  const map = L.map(host, {
    crs,
    minZoom: baseLayer(meta).minZoom,
    maxZoom: 2,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 120,
    maxBounds: bounds.pad(0.25),
    maxBoundsViscosity: 0.8,
    attributionControl: false,
  });
  map.fitBounds(bounds);
  return { map, bounds };
}

export function baseLayer(meta: AtlasMeta): TileLayerInfo {
  return meta.tileLayers.find((l) => l.id === 'base')!;
}

export function tileLayerOptions(info: TileLayerInfo, bounds: Leaflet.LatLngBounds): Leaflet.GridLayerOptions {
  return {
    tileSize: info.tileSize,
    minNativeZoom: info.minZoom,
    maxNativeZoom: 0,
    minZoom: info.minZoom,
    maxZoom: 2,
    bounds,
    noWrap: true,
    zIndex: info.id === 'base' ? 1 : 2,
    className: `atlas-tiles atlas-tiles--${info.id}`,
  };
}

/** Kartenpaket tiles are plain files on our server, outside the app (KARTENPAKET_TILES). */
export function kartenpaketTileLayer(L: L, info: TileLayerInfo, bounds: Leaflet.LatLngBounds): Leaflet.TileLayer {
  return L.tileLayer(kartenpaketTileUrl(info.id, '{z}', '{x}', '{y}'), tileLayerOptions(info, bounds));
}

export function kartenpaketTile(info: TileLayerInfo): TileSource {
  return (z, x, y) => fetch(kartenpaketTileUrl(info.id, z, x, y)).then((r) => (r.ok ? r.blob() : undefined));
}

/**
 * The Kartenpaket licence demands its link and the FANPROJEKT logo with every use, so both stay
 * visible in the corner (the map's own notices remain in the tiles).
 */
export function kartenpaketAttribution(licenseUrl: string): string {
  return (
    `<a class="atlas-fanprojekt" href="${licenseUrl}" target="_blank" rel="noopener" title="Lizenz des Kartenpakets">` +
    `<img src="${KARTENPAKET_PATH}/fanprojekt-logo.webp" alt="DSA-Fanprojekt" width="77" height="22" />` +
    `<span class="atlas-fanprojekt__long">Karte: Aventurien (Kartenpaket) · mit freundlicher Genehmigung der Ulisses Spiele GmbH ·</span>` +
    `<span>Lizenz</span></a>`
  );
}

/**
 * The whole map as one coarse image under the tiles. Scaled tiles (zoom between levels or past
 * native resolution) can leave hairline gaps between them; through those the matching landscape
 * colour shows instead of the sea-blue background. Stretching the tiles to overlap instead would
 * shift their content visibly at the tile borders.
 *
 * Returns the image's object URL for the caller to revoke, or null if the map went away meanwhile.
 */
export async function addBackdrop(L: L, map: Leaflet.Map, meta: AtlasMeta, getTile: TileSource, isAlive: () => boolean): Promise<string | null> {
  const base = baseLayer(meta);
  // Two levels above the coarsest: about 1500 × 2000 px for the whole map, fine enough that a
  // gap shows nearly the right colour, small enough to compose quickly.
  const z = Math.min(0, base.minZoom + 2);
  const span = base.tileSize / 2 ** z;
  const cols = Math.ceil(meta.map.width / span);
  const rows = Math.ceil(meta.map.height / span);
  const canvas = document.createElement('canvas');
  canvas.width = cols * base.tileSize;
  canvas.height = rows * base.tileSize;
  const ctx = canvas.getContext('2d')!;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const blob = await getTile(z, x, y);
      if (!blob) continue;
      const bitmap = await createImageBitmap(blob);
      ctx.drawImage(bitmap, x * base.tileSize, y * base.tileSize);
      bitmap.close();
    }
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8));
  if (!blob || !isAlive()) return null;
  const url = URL.createObjectURL(blob);
  map.createPane('backdrop').style.zIndex = '150'; // below Leaflet's tile pane (200)
  L.imageOverlay(url, [[0, 0], [rows * span, cols * span]], { pane: 'backdrop', interactive: false }).addTo(map);
  return url;
}

/** A scale bar in Meilen, in the loaded map's scale. */
export function addMilesScale(L: L, map: Leaflet.Map, milesPerPixel: () => number): void {
  const Scale = L.Control.extend({
    onAdd: () => {
      const el = L.DomUtil.create('div', 'atlas-scale');
      const update = () => {
        const milesPerScreenPx = milesPerPixel() / 2 ** map.getZoom();
        const target = milesPerScreenPx * 120;
        const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].reduce((best, n) => (n <= target ? n : best), 1);
        el.style.width = `${Math.round(nice / milesPerScreenPx)}px`;
        el.textContent = `${nice} Meilen`;
      };
      map.on('zoomend', update);
      update();
      return el;
    },
  }) as new (options: Leaflet.ControlOptions) => Leaflet.Control;
  new Scale({ position: 'bottomleft' }).addTo(map);
}

/**
 * Leaflet's stylesheet is a non-injected bundle (angular.json `"inject": false`), emitted unhashed
 * as leaflet.css. It is added once, when the first map opens.
 */
function loadLeafletCss(): Promise<void> {
  const href = 'leaflet.css';
  let link = document.querySelector<HTMLLinkElement>(`link[href="${href}"]`);
  if (link && hasRules(link)) return Promise.resolve();
  if (!link) {
    link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  }
  return new Promise((resolve) => {
    const done = () => {
      // Without these rules the tiles are not positioned and spill across the page. Typical cause:
      // a dev server started before angular.json declared the bundle answers with the SPA's HTML.
      if (!hasRules(link!)) console.error(`Atlas: ${href} wurde nicht als Stylesheet geladen – Dev-Server nach Änderungen an angular.json neu starten.`);
      resolve();
    };
    link!.addEventListener('load', done, { once: true });
    link!.addEventListener('error', done, { once: true });
  });
}

function hasRules(link: HTMLLinkElement): boolean {
  try {
    return (link.sheet?.cssRules.length ?? 0) > 0;
  } catch {
    return true; // cross-origin sheet: rules are unreadable, but it did load
  }
}

function kartenpaketTileUrl(layer: string, z: number | string, x: number | string, y: number | string): string {
  return `${KARTENPAKET_TILES}/${layer}/${z}/${x}/${y}.webp`;
}
