import { afterNextRender, ChangeDetectionStrategy, Component, effect, ElementRef, inject, NgZone, OnDestroy, signal, untracked, viewChild, ViewEncapsulation } from '@angular/core';
import type * as Leaflet from 'leaflet';
import {
  addBackdrop,
  addMilesScale,
  baseLayer,
  createAtlasMap,
  kartenpaketAttribution,
  kartenpaketTile,
  kartenpaketTileLayer,
  loadLeaflet,
} from '../map/base-map';
import { MARKER_STROKE, PLACE_STYLES, SELECTED_STROKE, WAY_STYLES } from '../map/map-styles';
import { Point } from '../models/atlas.models';
import { AtlasEditorStore, Drawing } from './atlas-editor.store';
import { EditorNode } from './network';
import { snapAnchor, snapTarget, SnapTarget } from './network-index';

/** Panes, bottom to top. Each canvas pane has its own renderer, so hit-testing follows this order. */
const PANES = { ways: 380, nodes: 450, selection: 460, drawing: 465, labels: 470 } as const;
/**
 * Panes that only show things. A canvas takes every click over its whole area, so one above the
 * nodes would swallow the clicks meant for them; these let clicks pass through.
 */
const DISPLAY_PANES = new Set<keyof typeof PANES>(['selection', 'drawing', 'labels']);

/** Unnamed routing places and junctions; named places use the planner's place styles. */
const NODE_STYLES = {
  unnamed: { radius: 3, fillColor: '#9e9e9e', color: '#3a3a3a' },
  junction: { radius: 2.5, fillColor: '#ffffff', color: '#1a1a1a' },
} as const;
const NODE_WEIGHT = 1.5;
/** Extra click margin of the canvas renderers (screen pixels): small dots stay clickable. */
const TOLERANCE = 4;
/** Largest clickable node radius: the biggest place dot plus stroke and tolerance. */
const MAX_HIT_PX = Math.max(...Object.values(PLACE_STYLES).map((s) => s.radius)) + NODE_WEIGHT / 2 + TOLERANCE;

/** Colour of the preview of what a click would dock to while drawing. */
const SNAP_COLOR = '#00b050';

/** Names are written from this zoom on; further out they would cover the map. */
const LABEL_ZOOM = -1.5;

/**
 * How close (in screen pixels) a click has to be to a way to hit it. Tighter while drawing, where a
 * hit ends the new way there — a course traced along another way would end too soon.
 */
const PICK_PX = { select: 7, draw: 4 } as const;

/** Handles to add a point sit only between points this far apart on screen; closer they would cover the points. */
const BETWEEN_MIN_PX = 30;

/**
 * The whole network on the Kartenpaket map: every place (unnamed ones too), every junction and
 * every way with its raw points — no smoothing, so what is drawn is exactly what is stored.
 * The selected node can be dragged; in add mode a click places a new place; in draw mode clicks
 * draw a way (on a node or way they anchor it there), a double click finishes it.
 */
@Component({
  selector: 'app-editor-map',
  template: `<div #host class="atlas-map" [class.editor-map--add]="store.mode() !== 'select'" role="application" aria-label="Karte mit dem gesamten Wegenetz"></div>`,
  styleUrls: ['../map/atlas-map.component.scss', './editor-map.component.scss'],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class EditorMapComponent implements OnDestroy {
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  protected readonly store = inject(AtlasEditorStore);
  private readonly zone = inject(NgZone);

  private L!: typeof Leaflet;
  private map: Leaflet.Map | null = null;
  private readonly ready = signal(false);
  private readonly view = signal(0); // bumped on every move/zoom
  private renderers = {} as Record<keyof typeof PANES, Leaflet.Canvas>;
  private networkLayer: Leaflet.LayerGroup | null = null;
  private selectionLayer: Leaflet.LayerGroup | null = null;
  private labelLayer: Leaflet.LayerGroup | null = null;
  private draftMarker: Leaflet.CircleMarker | null = null;
  private drawLayer: Leaflet.LayerGroup | null = null;
  /** The last leg of the drawing, following the mouse. */
  private rubberBand: Leaflet.Polyline | null = null;
  /** Preview of what a click would dock to while drawing. */
  private snapLayer: Leaflet.LayerGroup | null = null;
  private snapRing: Leaflet.CircleMarker | null = null;
  private snapKey = '';
  /** Last pointer position over the map; null when it left. */
  private pointer: Leaflet.LatLng | null = null;
  private frame = 0;
  private backdropUrl: string | null = null;
  private destroyed = false;

  constructor() {
    afterNextRender(() => void this.zone.runOutsideAngular(() => this.init()));

    effect(() => {
      if (!this.ready()) return;
      this.store.dataset(); // redraw on every change of the data
      untracked(() => this.renderNetwork());
    });
    effect(() => {
      if (!this.ready()) return;
      const node = this.store.selectedNode();
      const way = this.store.selectedWay();
      this.store.nodeWays();
      this.store.drawing(); // no vertex handles while a course is drawn
      this.view(); // handles between points only where there is room at this zoom
      untracked(() => this.renderSelection(node, way?.polyline ?? null));
    });
    effect(() => {
      if (!this.ready()) return;
      const show = this.store.showLabels();
      this.store.dataset();
      this.view();
      untracked(() => this.renderLabels(show));
    });
    effect(() => {
      if (!this.ready()) return;
      const draft = this.store.draft();
      untracked(() => this.renderDraft(draft));
    });
    effect(() => {
      if (!this.ready()) return;
      const drawing = this.store.drawing();
      untracked(() => {
        this.renderDrawing(drawing);
        this.updateSnap();
      });
    });
    effect(() => {
      const request = this.store.focusRequest();
      if (!this.ready() || !request) return;
      untracked(() => {
        const [first, ...more] = request.points;
        if (!more.length) this.map!.flyTo(this.latLng(first), Math.max(this.map!.getZoom(), -0.5), { duration: 0.6 });
        else this.map!.flyToBounds(this.L.latLngBounds(request.points.map((p) => this.latLng(p))), { padding: [48, 48], maxZoom: 0, duration: 0.6 });
      });
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.frame);
    this.map?.remove();
    this.map = null;
    if (this.backdropUrl) URL.revokeObjectURL(this.backdropUrl);
  }

  private async init(): Promise<void> {
    const meta = this.store.meta();
    const license = this.store.base()?.license;
    if (!meta) return;

    const L = await loadLeaflet();
    if (this.destroyed) return;
    this.L = L;
    const { map, bounds } = createAtlasMap(L, this.host().nativeElement, meta);
    if (license) L.control.attribution({ prefix: false }).addAttribution(kartenpaketAttribution(license.url)).addTo(map);
    addMilesScale(L, map, () => this.store.graph()?.milesPerPixel ?? 0);

    for (const [name, zIndex] of Object.entries(PANES)) {
      const pane = map.createPane(name);
      pane.style.zIndex = String(zIndex);
      if (DISPLAY_PANES.has(name as keyof typeof PANES)) pane.style.pointerEvents = 'none';
      this.renderers[name as keyof typeof PANES] = L.canvas({ pane: name, padding: 0.3, tolerance: TOLERANCE });
    }
    const base = baseLayer(meta);
    kartenpaketTileLayer(L, base, bounds).addTo(map);
    void addBackdrop(L, map, meta, kartenpaketTile(base), () => this.map === map).then((url) => (this.backdropUrl = url));

    map.on('click', (event: Leaflet.LeafletMouseEvent) => this.zone.run(() => this.onMapClick(event.latlng)));
    map.on('dblclick', () => this.store.drawing() && this.zone.run(() => this.store.finishDrawing()));
    // Outside Angular: the pointer moves many times a second; only a changed target reaches the store.
    map.on('mousemove', (event: Leaflet.LeafletMouseEvent) => this.pointerAt(event.latlng));
    map.on('mouseout', () => this.pointerAt(null));
    map.on('moveend', () => {
      this.pointerAt(this.pointer); // the zoom changes what lies within reach
      this.zone.run(() => this.view.update((v) => v + 1));
    });
    this.map = map;
    this.zone.run(() => this.ready.set(true));
  }

  /**
   * A click that hit no node. Ways are found here rather than by the canvas: the nodes' canvas lies
   * on top and takes every click, and ways often lie on top of each other anyway.
   */
  private onMapClick(latLng: Leaflet.LatLng): void {
    const at = this.point(latLng);
    const mode = this.store.mode();
    if (mode === 'add') return this.store.draft.set(at);
    if (mode === 'draw') return this.drawAt(latLng);
    const ways = this.waysAt(latLng, PICK_PX[mode]);
    if (!ways.length) return this.store.select(null);
    // Clicking again where the selected way lies switches to the next one there.
    const current = this.store.selection();
    const index = current?.kind === 'way' ? ways.indexOf(current.polyline) : -1;
    this.store.select({ kind: 'way', polyline: ways[(index + 1) % ways.length] }, { stacked: ways.length });
  }

  private renderNetwork(): void {
    this.networkLayer?.remove();
    const graph = this.store.graph();
    if (!graph || !this.map) return;
    const L = this.L;
    const group = L.layerGroup();

    for (const way of this.store.ways().values()) {
      const points = graph.polylines.get(way.polyline);
      if (!points) continue;
      L.polyline(
        points.map((p) => this.latLng(p)),
        // not interactive: clicks on ways are found in onMapClick
        { renderer: this.renderers.ways, ...WAY_STYLES[way.way], opacity: 0.9, interactive: false }
      ).addTo(group);
    }

    for (const node of this.store.nodes().values()) {
      L.circleMarker(this.latLng(node), { renderer: this.renderers.nodes, ...nodeStyle(node), weight: NODE_WEIGHT, fillOpacity: 1, bubblingMouseEvents: false })
        .bindTooltip(nodeLabel(node), { direction: 'top', className: 'atlas-hover-label' })
        .on('click', (event: Leaflet.LeafletMouseEvent) => this.zone.run(() => this.pickNode(node, event.latlng)))
        .addTo(group);
    }
    this.networkLayer = group.addTo(this.map);
  }

  /** A click on a node selects it; while drawing it anchors the way there; in add mode it places the draft. */
  private pickNode(node: EditorNode, latLng: Leaflet.LatLng): void {
    const mode = this.store.mode();
    if (mode === 'select') this.store.select({ kind: 'node', id: node.id });
    else if (mode === 'add') this.store.draft.set(this.point(latLng));
    else this.drawAt(latLng);
  }

  /** The ways within a few screen pixels of a point, nearest first. */
  private waysAt(latLng: Leaflet.LatLng, px: number): number[] {
    const index = this.store.index();
    if (!index) return [];
    return index
      .waysNear({ x: latLng.lng, y: latLng.lat }, px / 2 ** this.map!.getZoom())
      .map((w) => w.polyline)
      .filter((polyline) => this.store.ways().has(polyline));
  }

  /** What a click at this spot docks to while drawing — the preview and the click itself both ask here. */
  private snapAt(latLng: Leaflet.LatLng): SnapTarget {
    const at = { x: latLng.lng, y: latLng.lat };
    const dataset = this.store.dataset();
    const index = this.store.index();
    if (!dataset || !index) return { kind: 'free', at };
    const nodes = this.store.nodes();
    return snapTarget(dataset, index, at, {
      scale: 2 ** this.map!.getZoom(),
      wayPx: PICK_PX.draw,
      hitPx: (id) => nodeStyle(nodes.get(id)!).radius + NODE_WEIGHT / 2 + TOLERANCE,
      maxHitPx: MAX_HIT_PX,
    });
  }

  /**
   * A click while drawing. A new way docks to what the preview showed; a redrawn course only takes
   * points (a node's own position when one was hit).
   */
  private drawAt(latLng: Leaflet.LatLng): void {
    const click = this.point(latLng);
    const target = this.snapAt(latLng);
    if (this.store.drawing()?.target.kind !== 'new') {
      const at = target.kind === 'node' && target.via === null ? target.at : click;
      return this.store.drawClick({ ...at }, at);
    }
    this.store.drawClick(snapAnchor(target, click), target.kind === 'free' ? click : target.at);
  }

  /** Follows the pointer, at most once per frame. */
  private pointerAt(latLng: Leaflet.LatLng | null): void {
    this.pointer = latLng;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.updateSnap();
    });
  }

  /**
   * While a new way is drawn: highlights the way or node a click would dock to (a ring where the
   * new junction would go), points the rubber band there and tells the store for the panel text.
   */
  private updateSnap(): void {
    const drawing = this.store.drawing();
    const pointer = this.pointer;
    const target = this.map && pointer && drawing?.target.kind === 'new' ? this.snapAt(pointer) : null;
    const end = target && target.kind !== 'free' ? this.latLng(target.at) : pointer;
    if (end) this.moveRubberBand(end);

    const key = !target ? '' : target.kind === 'node' ? `node:${target.node}` : target.kind === 'way' ? `way:${target.polyline}` : 'free';
    this.host().nativeElement.classList.toggle('editor-map--snap', target !== null && target.kind !== 'free');
    if (key === this.snapKey) {
      if (target?.kind === 'way') this.snapRing?.setLatLng(this.latLng(target.at));
      return;
    }
    this.snapKey = key;
    this.renderSnap(target);
    this.zone.run(() => this.store.snap.set(target));
  }

  private renderSnap(target: SnapTarget | null): void {
    this.snapLayer?.remove();
    this.snapLayer = null;
    this.snapRing = null;
    const graph = this.store.graph();
    if (!target || target.kind === 'free' || !this.map || !graph) return;
    const L = this.L;
    const group = L.layerGroup();
    const style = { renderer: this.renderers.drawing, color: SNAP_COLOR, interactive: false };
    if (target.kind === 'way') {
      const points = graph.polylines.get(target.polyline);
      if (points) L.polyline(points.map((p) => this.latLng(p)), { ...style, weight: 8, opacity: 0.55 }).addTo(group);
      this.snapRing = L.circleMarker(this.latLng(target.at), { ...style, radius: 6, weight: 3, fillColor: '#ffffff', fillOpacity: 0.9 }).addTo(group);
    } else {
      const node = this.store.nodes().get(target.node);
      L.circleMarker(this.latLng(target.at), { ...style, radius: (node ? nodeStyle(node).radius : 3) + 5, weight: 3, fill: false }).addTo(group);
    }
    this.snapLayer = group.addTo(this.map);
  }

  /** The way being drawn: its points so far, and a rubber band from the last one to the mouse. */
  private renderDrawing(drawing: Drawing | null): void {
    this.drawLayer?.remove();
    this.drawLayer = null;
    this.rubberBand = null;
    const map = this.map!;
    if (!drawing) {
      map.doubleClickZoom.enable();
      return;
    }
    map.doubleClickZoom.disable();
    const L = this.L;
    const group = L.layerGroup();
    const points = [...(drawing.start ? [drawing.start.at] : []), ...drawing.points];
    const style = { renderer: this.renderers.drawing, color: '#7b1fa2', interactive: false };
    if (points.length) {
      L.polyline(points.map((p) => this.latLng(p)), { ...style, weight: 3 }).addTo(group);
      for (const p of points) L.circleMarker(this.latLng(p), { ...style, radius: 3, weight: 2, fillColor: '#ffffff', fillOpacity: 1 }).addTo(group);
      this.rubberBand = L.polyline([this.latLng(points.at(-1)!)], { ...style, weight: 2, dashArray: '4 4' }).addTo(group);
    }
    this.drawLayer = group.addTo(map);
  }

  private moveRubberBand(latLng: Leaflet.LatLng): void {
    const band = this.rubberBand;
    if (!band) return;
    const [anchor] = band.getLatLngs() as Leaflet.LatLng[];
    band.setLatLngs([anchor, latLng]);
  }

  /**
   * The selected node with a draggable handle and its ways highlighted; a selected way with a
   * halo, rings at both ends and handles on its course.
   */
  private renderSelection(node: EditorNode | null, polyline: number | null): void {
    this.selectionLayer?.remove();
    this.selectionLayer = null;
    const graph = this.store.graph();
    if (!this.map || !graph) return;
    const L = this.L;
    const group = L.layerGroup();
    const halo = (points: Point[], weight: number): Leaflet.Polyline =>
      L.polyline(points.map((p) => this.latLng(p)), { renderer: this.renderers.selection, color: '#ffe066', weight, opacity: 0.7, interactive: false }).addTo(group);
    const ring = (p: Point) =>
      L.circleMarker(this.latLng(p), { renderer: this.renderers.selection, radius: 9, color: SELECTED_STROKE, weight: 3, fill: false, interactive: false }).addTo(group);

    if (node) {
      for (const way of this.store.nodeWays()) {
        const points = graph.polylines.get(way.polyline);
        if (points) halo(points, 5);
      }
      const handle = this.handle(this.latLng(node), 'editor-drag-handle', 22, 'Ziehen zum Verschieben');
      handle.on('dragend', () => {
        const at = handle.getLatLng();
        this.zone.run(() => this.store.apply({ type: 'node.move', id: node.id, x: at.lng, y: at.lat, dragWays: this.store.dragWays() }));
      });
      handle.addTo(group);
    }
    const points = polyline === null ? null : graph.polylines.get(polyline);
    if (points) {
      const line = halo(points, 8);
      ring(points[0]);
      ring(points[points.length - 1]);
      if (!this.store.drawing()) this.addVertexHandles(group, polyline!, points, line);
    }
    this.selectionLayer = group.addTo(this.map);
  }

  /**
   * Handles on the selected way's course: dragging a point moves it, dragging the small handle
   * between two points adds one there, a right click on a point removes it. The ends belong to
   * their nodes and stay. While dragging, `line` shows the new course. A plain click on a handle
   * counts as a click on the map, so clicking again still switches to a way lying beneath.
   */
  private addVertexHandles(group: Leaflet.LayerGroup, polyline: number, points: Point[], line: Leaflet.Polyline): void {
    const L = this.L;
    const course = points.map((p) => this.latLng(p));
    const commit = (next: Leaflet.LatLng[]) => this.zone.run(() => this.store.reshapeWay(polyline, next.map((p) => this.point(p))));
    const scale = 2 ** this.map!.getZoom();
    const onClick = (latLng: Leaflet.LatLng) => this.onMapClick(latLng);

    for (let i = 0; i + 1 < course.length; i++) {
      const [a, b] = [course[i], course[i + 1]];
      if (this.map!.distance(a, b) * scale < BETWEEN_MIN_PX) continue;
      const between = this.handle(L.latLng((a.lat + b.lat) / 2, (a.lng + b.lng) / 2), 'editor-vertex editor-vertex--new', 9, 'Ziehen fügt hier einen Punkt ein', { onClick }).addTo(group);
      const withNew = () => [...course.slice(0, i + 1), between.getLatLng(), ...course.slice(i + 1)];
      between.on('drag', () => line.setLatLngs(withNew()));
      between.on('dragend', () => commit(withNew()));
    }
    for (let i = 1; i + 1 < course.length; i++) {
      const vertex = this.handle(course[i], 'editor-vertex', 12, 'Ziehen verschiebt den Punkt, Rechtsklick entfernt ihn', { zIndexOffset: 1000, onClick }).addTo(group);
      const moved = () => course.map((p, k) => (k === i ? vertex.getLatLng() : p));
      vertex.on('drag', () => line.setLatLngs(moved()));
      vertex.on('dragend', () => commit(moved()));
      vertex.on('contextmenu', (event: Leaflet.LeafletMouseEvent) => {
        L.DomEvent.stop(event.originalEvent);
        commit(course.filter((_, k) => k !== i));
      });
    }
  }

  /**
   * A draggable handle. It takes its own clicks — Leaflet hands a click on a marker that does not
   * listen for one on to the map —, and passes them on only if `onClick` says so.
   */
  private handle(at: Leaflet.LatLng, className: string, size: number, title: string, options: { zIndexOffset?: number; onClick?: (latLng: Leaflet.LatLng) => void } = {}): Leaflet.Marker {
    const L = this.L;
    return L.marker(at, { draggable: true, keyboard: false, title, zIndexOffset: options.zIndexOffset ?? 0, icon: L.divIcon({ className, iconSize: [size, size] }) }).on(
      'click',
      (event: Leaflet.LeafletMouseEvent) => options.onClick && this.zone.run(() => options.onClick!(event.latlng))
    );
  }

  /** Names of the places in view, to compare them with the names printed on the map. */
  private renderLabels(show: boolean): void {
    this.labelLayer?.remove();
    this.labelLayer = null;
    const map = this.map;
    if (!show || !map || map.getZoom() < LABEL_ZOOM) return;
    const L = this.L;
    const visible = map.getBounds().pad(0.1);
    const group = L.layerGroup();
    for (const node of this.store.nodes().values()) {
      if (node.kind !== 'place' || !visible.contains(this.latLng(node))) continue;
      L.marker(this.latLng(node), {
        pane: 'labels',
        interactive: false,
        keyboard: false,
        // iconSize null: the label sizes itself (Leaflet then sets no size or anchor margin either)
        icon: L.divIcon({ className: 'editor-label', html: escapeHtml(node.place!.name), iconSize: null }),
      }).addTo(group);
    }
    this.labelLayer = group.addTo(map);
  }

  private renderDraft(draft: Point | null): void {
    this.draftMarker?.remove();
    this.draftMarker = null;
    if (!draft || !this.map) return;
    this.draftMarker = this.L.circleMarker(this.latLng(draft), {
      renderer: this.renderers.selection,
      radius: 7,
      color: SELECTED_STROKE,
      weight: 2,
      dashArray: '3 3',
      fillColor: '#ffffff',
      fillOpacity: 0.8,
      interactive: false,
    }).addTo(this.map);
  }

  private latLng(p: Point): Leaflet.LatLng {
    return this.L.latLng(p.y, p.x);
  }

  private point(latLng: Leaflet.LatLng): Point {
    return { x: Math.round(latLng.lng * 10) / 10, y: Math.round(latLng.lat * 10) / 10 };
  }
}

function nodeStyle(node: EditorNode): { radius: number; fillColor: string; color: string } {
  if (node.kind !== 'place') return NODE_STYLES[node.kind];
  const style = PLACE_STYLES[node.place!.type];
  return { radius: style.radius, fillColor: style.fill, color: MARKER_STROKE };
}

export function nodeLabel(node: EditorNode): string {
  if (node.kind === 'place') return node.place!.name;
  return node.kind === 'junction' ? `Kreuzung #${node.id}` : `Unbenannter Knoten #${node.id}`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
