import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AtlasStateService } from '../atlas-state.service';
import { AtlasViewService } from '../atlas-view.service';
import { AREA_KIND_LABELS, areasAt } from '../geo/areas';
import { PLACE_STYLES } from '../map/map-styles';
import { wikiArticleUrl, wikiSearchUrl } from './wiki';

/** Facts about the selected place. Route actions are projected in by the workspace. */
@Component({
  selector: 'app-place-details',
  imports: [ButtonModule],
  templateUrl: './place-details.component.html',
  styleUrl: './detail-card.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class PlaceDetailsComponent {
  private readonly atlas = inject(AtlasStateService);
  protected readonly view = inject(AtlasViewService);

  protected readonly place = this.view.selectedPlace;
  protected readonly typeLabel = computed(() => {
    const place = this.place();
    return place ? PLACE_STYLES[place.type].label : '';
  });

  /** Realm, province … region the place lies in, for the era shown on the map. */
  protected readonly areas = computed(() => {
    const place = this.place();
    const dataset = this.atlas.dataset();
    if (!place || !dataset) return [];
    return areasAt(dataset, place, this.view.era()).map((hit) => ({ kind: AREA_KIND_LABELS[hit.kind], label: hit.label }));
  });

  protected readonly eraLabel = computed(() => this.atlas.dataset()?.eras.find((e) => e.key === this.view.era())?.label ?? '');

  /** The article when its title is known; for Kartenpaket places a search by name. */
  protected readonly wikiUrl = computed(() => {
    const place = this.place();
    if (place?.wiki) return wikiArticleUrl(place.wiki);
    return place?.searchable && this.atlas.source() === 'kartenpaket' ? wikiSearchUrl(place.name) : null;
  });

  /** Kartenpaket places were found automatically on the map — say so, and how sure it is. */
  protected readonly provenance = computed(() => {
    const place = this.place();
    if (!place?.source) return null;
    if (place.status === 'verified') return 'Aus der Kartenpaket-Karte, von Hand geprüft';
    const sure = (place.confidence ?? 0) >= 0.8 ? 'sicher' : (place.confidence ?? 0) >= 0.6 ? 'wahrscheinlich' : 'unsicher';
    return `Automatisch aus der Kartenpaket-Karte erkannt (${sure})${place.labelled === false ? ', dort ohne Beschriftung' : ''}`;
  });

  protected readonly inhabitants = computed(() => {
    const n = this.place()?.inhabitants;
    return n ? n.toLocaleString('de-DE') : null;
  });

  protected focus(): void {
    const place = this.place();
    if (place) this.view.select(place.id, { focus: true });
  }
}
