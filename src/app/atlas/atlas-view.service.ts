import { computed, inject, Injectable, linkedSignal, signal } from '@angular/core';
import { AtlasStateService } from './atlas-state.service';
import { buildWayIndex, traceWay, WayCourse } from './geo/way-course';
import { AreaKind, AtlasPlace, Point } from './models/atlas.models';

/** Which area overlay the map shows; political kinds follow the chosen era. */
export type AreaOverlay = AreaKind | 'none';

/** What the user picked: a place (or named water), a way on the map, or any other spot. */
export type MapSelection = { kind: 'place'; placeId: number } | { kind: 'way'; polyline: number } | { kind: 'point'; point: Point };

/**
 * View state of the map workspace: selection, layer switches and requests to move the map.
 * Provided by the workspace component, so it starts fresh on every visit.
 */
@Injectable()
export class AtlasViewService {
  private readonly atlas = inject(AtlasStateService);

  readonly placeById = computed(() => new Map((this.atlas.dataset()?.places ?? []).map((p) => [p.id, p])));

  /** All places a user can look for, alphabetically (German collation: Ä next to A). */
  readonly searchablePlaces = computed(() => {
    const collator = new Intl.Collator('de');
    return (this.atlas.dataset()?.places ?? []).filter((p) => p.searchable).sort((a, b) => collator.compare(a.name, b.name));
  });

  private readonly wayIndex = computed(() => {
    const graph = this.atlas.graph();
    return graph ? buildWayIndex(graph) : null;
  });

  readonly selection = signal<MapSelection | null>(null);

  readonly selectedPlace = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'place' ? (this.placeById().get(selection.placeId) ?? null) : null;
  });

  readonly selectedWay = computed<WayCourse | null>(() => {
    const selection = this.selection();
    const graph = this.atlas.graph();
    const index = this.wayIndex();
    if (selection?.kind !== 'way' || !graph || !index) return null;
    return traceWay(index, graph, this.placeById(), selection.polyline);
  });

  readonly selectedPoint = computed(() => {
    const selection = this.selection();
    return selection?.kind === 'point' ? selection.point : null;
  });

  /** Era of the political overlays; resets to the dataset's default era after a re-import. */
  readonly era = linkedSignal(() => {
    const eras = this.atlas.dataset()?.eras ?? [];
    return (eras.find((e) => e.isDefault) ?? eras[0])?.key ?? '';
  });

  readonly areaOverlay = signal<AreaOverlay>('none');
  readonly showPlaces = signal(true);
  readonly showTerrainNames = signal(true);
  readonly showWaterNames = signal(true);
  readonly showWays = signal(false);

  /**
   * A request for the map to show these points: one is flown to, several are fitted into view.
   * A new object each time, so equal targets still fire.
   */
  readonly focusRequest = signal<{ points: Point[] } | null>(null);

  select(placeId: number | null, options: { focus?: boolean } = {}): void {
    this.selection.set(placeId === null ? null : { kind: 'place', placeId });
    const place = placeId === null ? null : this.placeById().get(placeId);
    if (place && options.focus) this.focus([place]);
  }

  selectWay(polyline: number): void {
    this.selection.set({ kind: 'way', polyline });
  }

  selectPoint(point: Point): void {
    this.selection.set({ kind: 'point', point });
  }

  clearSelection(): void {
    this.selection.set(null);
  }

  focus(points: Point[]): void {
    if (points.length) this.focusRequest.set({ points });
  }
}
