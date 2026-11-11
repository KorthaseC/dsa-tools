import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AutoCompleteModule } from 'primeng/autocomplete';
import { AtlasViewService } from '../atlas-view.service';
import { searchPlaces } from '../geo/place-search';
import { PLACE_STYLES } from '../map/map-styles';
import { AtlasPlace } from '../models/atlas.models';

/** Autocomplete over all places of the loaded atlas (or over `places`, e.g. in the dataset editor). */
@Component({
  selector: 'app-place-search',
  imports: [AutoCompleteModule, FormsModule],
  template: `
    <p-autocomplete
      [(ngModel)]="value"
      [suggestions]="suggestions()"
      (completeMethod)="search($event.query)"
      (onSelect)="pick($event.value)"
      optionLabel="name"
      [placeholder]="placeholder()"
      [inputId]="inputId()"
      [ariaLabel]="ariaLabel()"
      [delay]="60"
      [forceSelection]="true"
      appendTo="body"
      class="w-full"
      inputStyleClass="w-full"
    >
      <ng-template #item let-place>
        <div class="atlas-place-option">
          <span>{{ place.name }}</span>
          <small>{{ typeLabel(place) }}</small>
        </div>
      </ng-template>
      <ng-template #empty>Kein Ort gefunden</ng-template>
    </p-autocomplete>
  `,
  styles: `
    :host {
      display: block;
    }
    .atlas-place-option {
      display: flex;
      justify-content: space-between;
      gap: 1rem;
      width: 100%;
    }
    small {
      opacity: 0.7;
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class PlaceSearchComponent {
  private readonly view = inject(AtlasViewService, { optional: true });

  /** Places to search; by default the planner's searchable places. */
  readonly places = input<readonly AtlasPlace[] | null>(null);
  readonly placeholder = input('Ort suchen …');
  readonly ariaLabel = input('Ort suchen');
  readonly inputId = input<string>();
  /** Empty the field after a pick (waypoint inputs) instead of showing the chosen name. */
  readonly clearOnSelect = input(false);
  readonly picked = output<AtlasPlace>();

  protected value: AtlasPlace | string | null = null;
  protected readonly suggestions = signal<AtlasPlace[]>([]);

  protected search(query: string): void {
    this.suggestions.set(searchPlaces(this.places() ?? this.view?.searchablePlaces() ?? [], query));
  }

  protected pick(place: AtlasPlace): void {
    this.picked.emit(place);
    if (this.clearOnSelect()) setTimeout(() => (this.value = null));
  }

  protected typeLabel(place: AtlasPlace): string {
    return PLACE_STYLES[place.type].label;
  }
}
