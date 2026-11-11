import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AtlasStateService } from '../atlas-state.service';
import { AtlasViewService } from '../atlas-view.service';
import { AREA_KIND_LABELS, areasAt, ERA_AREA_KINDS } from '../geo/areas';
import { nearestPlace } from '../geo/nearby';
import { AtlasPlace } from '../models/atlas.models';
import { formatMiles } from '../routing/route-summary';
import { wikiSearchUrl } from './wiki';

/** How far to look for the nearest place. */
const NEAREST_PLACE_MILES = 120;

/** A spot picked on the map away from places and ways: which realm, region or sea it lies in. */
@Component({
  selector: 'app-point-details',
  imports: [ButtonModule],
  templateUrl: './point-details.component.html',
  styleUrl: './detail-card.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class PointDetailsComponent {
  private readonly atlas = inject(AtlasStateService);
  protected readonly view = inject(AtlasViewService);

  protected readonly point = this.view.selectedPoint;

  protected readonly areas = computed(() => {
    const point = this.point();
    const dataset = this.atlas.dataset();
    if (!point || !dataset) return [];
    return areasAt(dataset, point, this.view.era()).map((hit) => ({
      kind: AREA_KIND_LABELS[hit.kind],
      label: hit.label,
      wiki: wikiSearchUrl(hit.label),
      political: ERA_AREA_KINDS.has(hit.kind),
    }));
  });

  /** Without area layers (Kartenpaket) there is nothing to report, so no "no areas" note either. */
  protected readonly hasAreaLayers = computed(() => !!this.atlas.dataset()?.areaLayers.length);

  /** A sea is named after its area; elsewhere "Kartenpunkt". */
  protected readonly title = computed(() => this.areas().find((a) => a.kind === AREA_KIND_LABELS.sea)?.label ?? 'Kartenpunkt');

  /** Only realms and their parts belong to an era; regions and seas are timeless. */
  protected readonly eraLabel = computed(() =>
    this.areas().some((a) => a.political) ? (this.atlas.dataset()?.eras.find((e) => e.key === this.view.era())?.label ?? '') : ''
  );

  protected readonly nearest = computed(() => {
    const point = this.point();
    const dataset = this.atlas.dataset();
    const milesPerPixel = this.atlas.graph()?.milesPerPixel;
    if (!point || !dataset || !milesPerPixel) return null;
    const place = nearestPlace(dataset.places, point, NEAREST_PLACE_MILES / milesPerPixel, (p) => p.searchable && p.type !== 'w');
    return place ? { place, miles: formatMiles(Math.hypot(place.x - point.x, place.y - point.y) * milesPerPixel) } : null;
  });

  protected pick(place: AtlasPlace): void {
    this.view.select(place.id, { focus: true });
  }
}
