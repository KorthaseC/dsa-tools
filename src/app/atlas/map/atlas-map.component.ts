import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  effect,
  ElementRef,
  inject,
  NgZone,
  OnDestroy,
  signal,
  untracked,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import type * as Leaflet from 'leaflet';
import { AtlasRouteService } from '../atlas-route.service';
import { AtlasStateService } from '../atlas-state.service';
import { AtlasViewService } from '../atlas-view.service';
import { AtlasDbService } from '../data/atlas-db.service';
import { nearestPlace, nearestPolyline } from '../geo/nearby';
import { smoothPath } from '../geo/smooth-path';
import { sectionPoints, WayCourse } from '../geo/way-course';
import { AtlasDataset, AtlasPlace, PlaceType, Point, TileLayerId, TileLayerInfo, WayType } from '../models/atlas.models';
import { orientPolyline } from '../routing/graph';
import { RoutePlanResult } from '../routing/route-planner';
import {
  addBackdrop,
  addMilesScale,
  baseLayer,
  createAtlasMap,
  kartenpaketAttribution,
  kartenpaketTile,
  kartenpaketTileLayer,
  loadLeaflet,
  tileLayerOptions,
  TileSource,
} from './base-map';
import { AREA_COLORS, MARKER_STROKE, PLACE_STYLES, ROUTE_STYLES, SELECTED_STROKE, WAY_STYLES } from './map-styles';

type L = typeof Leaflet;

/** Panes, bottom to top. Each canvas pane gets its own renderer so hit-testing follows this order. */
const PANES = { areas: 350, ways: 380, route: 420, places: 450 } as const;

/** Click reach in screen pixels: water names are written beside their point, ways are thin. */
const WATER_HIT_PX = 24;
const WAY_HIT_PX = 8;

interface RouteBadge {
  place: AtlasPlace;
  role: 'start' | 'stop' | 'goal';
  text: string;
}

/** Label priority, biggest first. */
const TYPE_RANK: Record<PlaceType, number> = { m: 0, c: 1, t: 2, s: 3, l: 4, v: 5, w: 6 };
/** Rough label width per character in screen px (font size differs per type, see the SCSS). */
const CHAR_WIDTH: Record<PlaceType, number> = { m: 11, c: 8, t: 7, s: 7, v: 7, l: 7, w: 7 };

/**
 * The Leaflet map. Leaflet touches `window` when its module evaluates, so it is imported only in
 * the browser, after the first render — the page itself is prerendered without it.
 *
 * Coordinates: a CRS whose LatLng is simply (y, x) in map pixels at zoom 0, y pointing down.
 */
@Component({
  selector: 'app-atlas-map',
  template: `<div #host class="atlas-map" role="application" aria-label="Interaktive Karte von Aventurien"></div>`,
  styleUrl: './atlas-map.component.scss',
  // Leaflet builds its DOM outside Angular's templates; emulated encapsulation could not reach it.
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class AtlasMapComponent implements OnDestroy {
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly atlas = inject(AtlasStateService);
  private readonly view = inject(AtlasViewService);
  private readonly route = inject(AtlasRouteService);
  private readonly db = inject(AtlasDbService);
  private readonly zone = inject(NgZone);

  private L!: L;
  private map: Leaflet.Map | null = null;
  private readonly ready = signal(false);
  private readonly zoom = signal(0);

  private readonly tileLayers = new Map<TileLayerId, Leaflet.GridLayer>();
  private readonly markers = new Map<number, Leaflet.CircleMarker>();
  private markerLayer!: Leaflet.LayerGroup;
  private selectionMarker: Leaflet.CircleMarker | null = null;
  private wayLayer: Leaflet.LayerGroup | null = null;
  private areaLayer: Leaflet.LayerGroup | null = null;
  private routeLayer: Leaflet.LayerGroup | null = null;
  private courseLayer: Leaflet.LayerGroup | null = null;
  private backdropUrl: string | null = null;
  /** Waypoints the map was last fitted to — re-fit only when they change, not on a new travel mode. */
  private fittedWaypoints = '';
  private renderers = {} as Record<keyof typeof PANES, Leaflet.Canvas>;
  private destroyed = false;

  constructor() {
    afterNextRender(() => void this.zone.runOutsideAngular(() => this.init()));

    effect(() => {
      if (!this.ready()) return;
      this.toggleTiles('terrainNames', this.view.showTerrainNames());
      this.toggleTiles('waterNames', this.view.showWaterNames());
    });
    effect(() => {
      if (!this.ready()) return;
      const show = this.view.showPlaces();
      this.zoom(); // re-filter on every zoom change
      untracked(() => (show ? this.refreshMarkers() : this.clearMarkers()));
    });
    effect(() => {
      if (!this.ready()) return;
      const place = this.view.selectedPlace();
      this.renderSelection(place ?? this.view.selectedPoint(), place ? PLACE_STYLES[place.type].radius + 5 : 7);
    });
    effect(() => {
      if (!this.ready()) return;
      this.renderCourse(this.view.selectedWay());
    });
    effect(() => {
      if (!this.ready()) return;
      this.renderWays(this.view.showWays());
    });
    effect(() => {
      if (!this.ready()) return;
      this.renderAreas(this.view.areaOverlay(), this.view.era());
    });
    effect(() => {
      if (!this.ready()) return;
      const result = this.route.result();
      const start = this.route.start();
      const goal = this.route.goal();
      const badges: RouteBadge[] = [
        ...(start ? [{ place: start, role: 'start' as const, text: 'A' }] : []),
        ...this.route.stops().map((place, i) => ({ place, role: 'stop' as const, text: String(i + 1) })),
        ...(goal ? [{ place: goal, role: 'goal' as const, text: 'B' }] : []),
      ];
      untracked(() => this.renderRoute(result, badges));
    });
    effect(() => {
      const request = this.view.focusRequest();
      if (!this.ready() || !request) return;
      untracked(() => {
        const map = this.map!;
        const [first, ...more] = request.points;
        if (!more.length) map.flyTo(this.latLng(first), Math.max(map.getZoom(), -1), { duration: 0.8 });
        else map.flyToBounds(this.L.latLngBounds(request.points.map((p) => this.latLng(p))), { padding: [48, 48], maxZoom: -0.5, duration: 0.8 });
      });
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.map?.remove();
    this.map = null;
    if (this.backdropUrl) URL.revokeObjectURL(this.backdropUrl);
  }

  private async init(): Promise<void> {
    const meta = this.atlas.meta();
    if (!meta || !this.atlas.dataset()) return;

    const L = await loadLeaflet();
    // Switching the map source while Leaflet loads destroys this component; its element is detached then.
    if (this.destroyed) return;
    this.L = L;
    const { map, bounds } = createAtlasMap(L, this.host().nativeElement, meta);
    L.control.attribution({ prefix: false }).addAttribution(this.attribution()).addTo(map);
    addMilesScale(L, map, () => this.atlas.graph()?.milesPerPixel ?? 0);

    for (const [name, zIndex] of Object.entries(PANES)) {
      map.createPane(name).style.zIndex = String(zIndex);
      this.renderers[name as keyof typeof PANES] = L.canvas({ pane: name, padding: 0.3 });
    }
    for (const info of meta.tileLayers) this.tileLayers.set(info.id, this.createTileLayer(info, bounds));
    this.tileLayers.get('base')!.addTo(map);
    this.markerLayer = L.layerGroup().addTo(map);

    void addBackdrop(L, map, meta, this.tileSource(baseLayer(meta)), () => this.map === map).then((url) => (this.backdropUrl = url));

    map.on('zoomend', () => this.zoom.set(map.getZoom()));
    map.on('moveend', () => this.view.showPlaces() && this.refreshMarkers());
    map.on('click', (event: Leaflet.LeafletMouseEvent) => this.zone.run(() => this.onMapClick(event.latlng)));
    this.map = map;
    this.zoom.set(map.getZoom());
    this.zone.run(() => this.ready.set(true));
  }

  /** Import: the user's module. Kartenpaket: logo and licence link, as its licence demands. */
  private attribution(): string {
    const license = this.atlas.dataset()?.license;
    if (this.atlas.source() !== 'kartenpaket' || !license) return 'Karte & Ortsdaten © Ulisses Spiele (aus deinem Modul „DSA 5 Atlas“)';
    return kartenpaketAttribution(license.url);
  }

  /** Tiles of a layer: from IndexedDB (import) or from the shipped assets (Kartenpaket). */
  private tileSource(info: TileLayerInfo): TileSource {
    if (this.atlas.source() === 'kartenpaket') return kartenpaketTile(info);
    return (z, x, y) => this.db.getTile(info.id, z, x, y);
  }

  /** Kartenpaket tiles are plain files; IndexedDB tiles need the custom layer below. */
  private createTileLayer(info: TileLayerInfo, bounds: Leaflet.LatLngBounds): Leaflet.GridLayer {
    if (this.atlas.source() === 'kartenpaket') return kartenpaketTileLayer(this.L, info, bounds);
    const db = this.db;
    const IdbTiles = this.L.GridLayer.extend({
      createTile(coords: Leaflet.Coords, done: Leaflet.DoneCallback): HTMLElement {
        const img = document.createElement('img');
        img.alt = '';
        db.getTile(info.id, coords.z, coords.x, coords.y).then(
          (blob) => {
            if (!blob) {
              // An <img> without src renders with a border in Chrome; empty overlay areas must stay invisible.
              img.style.visibility = 'hidden';
              return done(undefined, img);
            }
            const url = URL.createObjectURL(blob);
            img.onload = () => {
              URL.revokeObjectURL(url);
              done(undefined, img);
            };
            img.onerror = () => {
              URL.revokeObjectURL(url);
              done(new Error(`Kachel ${info.id}/${coords.z}/${coords.x}/${coords.y} defekt`), img);
            };
            img.src = url;
          },
          (err) => done(err, img)
        );
        return img;
      },
    }) as new (options: Leaflet.GridLayerOptions) => Leaflet.GridLayer;
    return new IdbTiles(tileLayerOptions(info, bounds));
  }

  private toggleTiles(id: TileLayerId, show: boolean): void {
    const layer = this.tileLayers.get(id);
    if (!layer || !this.map) return;
    if (show) layer.addTo(this.map);
    else layer.remove();
  }

  /**
   * Keeps markers only for places in (and slightly around) the view that are big enough for the
   * current zoom — a few hundred instead of all ~2300, each with at most one label element.
   */
  private refreshMarkers(): void {
    const map = this.map;
    const dataset = this.atlas.dataset();
    if (!map || !dataset) return;
    const zoom = map.getZoom();
    const visible = map.getBounds().pad(0.2);
    const shown = dataset.places.filter(
      (place) => place.searchable && zoom >= PLACE_STYLES[place.type].markerZoom && visible.contains(this.latLng(place))
    );
    const labelled = this.placeLabels(shown, zoom);
    const wanted = new Set<number>();

    for (const place of shown) {
      wanted.add(place.id);
      const withLabel = labelled.has(place.id);
      const existing = this.markers.get(place.id);
      if (existing && existing.getTooltip()?.options.permanent === withLabel) continue;
      existing?.remove();
      this.markers.set(place.id, this.createMarker(place, withLabel));
    }
    for (const [id, marker] of this.markers) {
      if (wanted.has(id)) continue;
      marker.remove();
      this.markers.delete(id);
    }
  }

  /**
   * Which places get a written name: important places claim their spot first, a name that would
   * overlap one already placed is left out (it appears when zoomed in). Boxes are measured in
   * absolute pixels of the zoom level, so panning does not reshuffle the names.
   */
  private placeLabels(places: AtlasPlace[], zoom: number): Set<number> {
    const candidates = places
      .filter((p) => zoom >= PLACE_STYLES[p.type].labelZoom)
      .sort((a, b) => TYPE_RANK[a.type] - TYPE_RANK[b.type] || (b.inhabitants ?? 0) - (a.inhabitants ?? 0));
    const taken: Array<[number, number, number, number]> = [];
    const result = new Set<number>();
    for (const place of candidates) {
      const style = PLACE_STYLES[place.type];
      const p = this.map!.project(this.latLng(place), zoom);
      const box: [number, number, number, number] = [p.x - style.radius - 2, p.y - 9, p.x + style.radius + 6 + place.name.length * CHAR_WIDTH[place.type], p.y + 9];
      if (taken.some((t) => box[0] < t[2] && t[0] < box[2] && box[1] < t[3] && t[1] < box[3])) continue;
      taken.push(box);
      result.add(place.id);
    }
    return result;
  }

  private clearMarkers(): void {
    this.markerLayer?.clearLayers();
    this.markers.clear();
  }

  private createMarker(place: AtlasPlace, labelled: boolean): Leaflet.CircleMarker {
    const style = PLACE_STYLES[place.type];
    const marker = this.L.circleMarker(this.latLng(place), {
      renderer: this.renderers.places,
      radius: style.radius,
      color: MARKER_STROKE,
      weight: 1.5,
      fillColor: style.fill,
      fillOpacity: 1,
      // A click on a place must not also reach the map, which would pick the way through it.
      bubblingMouseEvents: false,
    });
    if (labelled) {
      marker.bindTooltip(place.name, {
        permanent: true,
        // The written name is clickable like the marker itself.
        interactive: true,
        direction: 'right',
        offset: [style.radius + 2, 0],
        className: `atlas-label atlas-label--${place.type}`,
      });
    } else {
      marker.bindTooltip(place.name, { direction: 'top', className: 'atlas-hover-label' });
    }
    marker.on('click', () => this.zone.run(() => this.view.select(place.id)));
    return marker.addTo(this.markerLayer);
  }

  /** Ring around the selected place or the picked spot on the map. */
  private renderSelection(target: Point | null, radius: number): void {
    this.selectionMarker?.remove();
    this.selectionMarker = null;
    if (!target || !this.map) return;
    this.selectionMarker = this.L.circleMarker(this.latLng(target), {
      renderer: this.renderers.places,
      radius,
      color: SELECTED_STROKE,
      weight: 3,
      fill: false,
      interactive: false,
    }).addTo(this.map);
  }

  /**
   * Picks what lies under a click: a named water (its name is written beside its point), else a
   * way passing close by, else the spot itself. Places are handled by their markers.
   */
  private onMapClick(latLng: Leaflet.LatLng): void {
    const dataset = this.atlas.dataset();
    const graph = this.atlas.graph();
    if (!dataset || !graph || !this.map) return;
    const point = { x: latLng.lng, y: latLng.lat };
    const mapPxPerScreenPx = 1 / 2 ** this.map.getZoom();

    const water = nearestPlace(dataset.places, point, WATER_HIT_PX * mapPxPerScreenPx, (p) => p.type === 'w' && p.searchable);
    if (water) return this.view.select(water.id);
    const polyline = nearestPolyline(graph, point, WAY_HIT_PX * mapPxPerScreenPx);
    if (polyline !== null) return this.view.selectWay(polyline);
    this.view.selectPoint(point);
  }

  /** The whole way network, coloured by way type (one polyline per drawn way). */
  private renderWays(show: boolean): void {
    this.wayLayer?.remove();
    this.wayLayer = null;
    const dataset = this.atlas.dataset();
    const graph = this.atlas.graph();
    if (!show || !dataset || !graph || !this.map) return;

    const wayOf = new Map<number, WayType>();
    for (const edges of Object.values(dataset.connections)) for (const e of edges) if (!wayOf.has(e.polyline) || e.way === 'f') wayOf.set(e.polyline, e.way);

    const group = this.L.layerGroup();
    for (const [id, line] of graph.polylines) {
      const way = wayOf.get(id) ?? 's';
      this.L.polyline(this.drawn(line, way), { renderer: this.renderers.ways, interactive: false, ...WAY_STYLES[way], opacity: 0.85 }).addTo(group);
    }
    this.wayLayer = group.addTo(this.map);
  }

  /** The traced course of a clicked way, the clicked stretch with a light halo. */
  private renderCourse(course: WayCourse | null): void {
    this.courseLayer?.remove();
    this.courseLayer = null;
    const graph = this.atlas.graph();
    if (!course || !graph || !this.map) return;

    const L = this.L;
    const style = ROUTE_STYLES[course.way];
    const all = this.drawn(sectionPoints(graph, course.sections), course.way);
    const clicked = this.drawn(sectionPoints(graph, [course.sections[course.selected]]), course.way);
    const common = { renderer: this.renderers.route, interactive: false };
    this.courseLayer = L.layerGroup([
      L.polyline(all, { ...common, color: '#1a0f04', weight: style.weight + 6, opacity: 0.55 }),
      L.polyline(clicked, { ...common, color: '#fffbe8', weight: style.weight + 6, opacity: 0.9 }),
      L.polyline(all, { ...common, color: style.color, weight: style.weight + 1, dashArray: style.dashArray, opacity: 1 }),
    ]).addTo(this.map);
  }

  /** Map points to drawn coordinates; land and river ways are rounded, sea routes stay straight courses. */
  private drawn(points: Point[], way: WayType): Leaflet.LatLng[] {
    return (way === 'm' ? points : smoothPath(points)).map((p) => this.latLng(p));
  }

  private renderAreas(kind: string, era: string): void {
    this.areaLayer?.remove();
    this.areaLayer = null;
    const dataset = this.atlas.dataset();
    if (kind === 'none' || !dataset || !this.map) return;

    const color = AREA_COLORS[kind as keyof typeof AREA_COLORS];
    const group = this.L.layerGroup();
    for (const layer of areaLayersFor(dataset, kind, era)) {
      for (const area of layer.areas) {
        const polygon = this.L.polygon(
          area.polygons.map((rings) => rings.map(flatToLatLngs)),
          { renderer: this.renderers.areas, color, weight: 1.5, opacity: 0.9, fillColor: color, fillOpacity: 0.08 }
        );
        polygon.bindTooltip(area.label, { sticky: true, className: 'atlas-hover-label' });
        polygon.on('mouseover', () => polygon.setStyle({ fillOpacity: 0.22 }));
        polygon.on('mouseout', () => polygon.setStyle({ fillOpacity: 0.08 }));
        polygon.addTo(group);
      }
    }
    this.areaLayer = group.addTo(this.map);
  }

  /** The planned route: each stage in its way colour over a dark casing, plus lettered waypoints. */
  private renderRoute(result: RoutePlanResult | null, badges: RouteBadge[]): void {
    this.routeLayer?.remove();
    this.routeLayer = null;
    const graph = this.atlas.graph();
    if (!graph || !this.map || !badges.length) return;

    const L = this.L;
    const group = L.layerGroup();
    const bounds = L.latLngBounds([]);
    if (result?.ok) {
      for (const stage of result.route.legs.flatMap((leg) => leg.stages)) {
        const points: Point[] = [];
        for (const step of stage.steps) {
          const line = graph.polylines.get(step.edge.polyline) ?? [graph.positions.get(step.from)!, graph.positions.get(step.edge.to)!];
          const oriented = orientPolyline(line, graph.positions.get(step.from)!);
          points.push(...(points.length ? oriented.slice(1) : oriented));
        }
        const latLngs = this.drawn(points, stage.way);
        const style = ROUTE_STYLES[stage.way];
        L.polyline(latLngs, { renderer: this.renderers.route, color: '#1a0f04', weight: style.weight + 5, opacity: 0.6, interactive: false }).addTo(group);
        L.polyline(latLngs, { renderer: this.renderers.route, color: style.color, weight: style.weight + 1, dashArray: style.dashArray, opacity: 1, interactive: false }).addTo(group);
        latLngs.forEach((ll) => bounds.extend(ll));
      }
    }

    for (const { place, role, text } of badges) {
      const icon = L.divIcon({ className: `atlas-route-badge atlas-route-badge--${role}`, html: text, iconSize: [26, 26] });
      L.marker(this.latLng(place), { icon, title: place.name, keyboard: false })
        .on('click', () => this.zone.run(() => this.view.select(place.id)))
        .addTo(group);
      bounds.extend(this.latLng(place));
    }
    this.routeLayer = group.addTo(this.map);

    const key = badges.map((b) => b.place.id).join(',');
    if (key !== this.fittedWaypoints && result?.ok && bounds.isValid()) {
      this.map.flyToBounds(bounds, { padding: [48, 48], maxZoom: -0.5, duration: 0.8 });
    }
    this.fittedWaypoints = key;
  }

  private latLng(p: Point): Leaflet.LatLng {
    return this.L.latLng(p.y, p.x);
  }
}

function flatToLatLngs(flat: number[]): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  for (let i = 0; i + 1 < flat.length; i += 2) result.push([flat[i + 1], flat[i]]);
  return result;
}

/** Political kinds belong to an era; landscapes are the same in every era. */
function areaLayersFor(dataset: AtlasDataset, kind: string, era: string) {
  return dataset.areaLayers.filter((l) => l.kind === kind && (l.era === null || l.era === era));
}
