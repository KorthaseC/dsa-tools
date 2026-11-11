import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { InputNumberModule } from 'primeng/inputnumber';
import { MessageModule } from 'primeng/message';
import { SelectModule } from 'primeng/select';
import { AtlasRouteService } from '../atlas-route.service';
import { AtlasViewService } from '../atlas-view.service';
import { ROUTE_STYLES } from '../map/map-styles';
import { AtlasPlace, TravelCategory } from '../models/atlas.models';
import { dailyHoursFor } from '../routing/route-planner';
import { formatDays, formatHours, formatMiles, summarizeRoute, totalsByCategory } from '../routing/route-summary';
import { CATEGORY_LABELS, TRAVEL_MODE_BY_ID, TRAVEL_MODES, TravelMode } from '../routing/travel-modes.const';
import { PlaceSearchComponent } from './place-search.component';

const CATEGORIES: TravelCategory[] = ['road', 'river', 'sea'];
/** Long "über …" lists are cut to this many names. */
const VIA_LIMIT = 6;

/** Waypoints, means of travel and the resulting journey with its stages. */
@Component({
  selector: 'app-route-panel',
  imports: [FormsModule, ButtonModule, CheckboxModule, InputNumberModule, MessageModule, SelectModule, PlaceSearchComponent],
  templateUrl: './route-panel.component.html',
  styleUrl: './route-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class RoutePanelComponent {
  protected readonly route = inject(AtlasRouteService);
  private readonly view = inject(AtlasViewService);

  protected readonly categories = CATEGORIES;
  protected readonly categoryLabels = CATEGORY_LABELS;
  protected readonly modesFor: Record<TravelCategory, TravelMode[]> = {
    road: TRAVEL_MODES.filter((m) => m.category === 'road'),
    river: TRAVEL_MODES.filter((m) => m.category === 'river'),
    sea: TRAVEL_MODES.filter((m) => m.category === 'sea'),
  };
  protected readonly wayStyles = ROUTE_STYLES;
  protected readonly viaLimit = VIA_LIMIT;
  protected readonly format = { miles: formatMiles, hours: formatHours, days: formatDays };

  protected readonly legs = computed(() => {
    const result = this.route.result();
    return result?.ok ? summarizeRoute(result.route, this.view.placeById()) : [];
  });

  protected readonly totals = computed(() => {
    const result = this.route.result();
    if (!result?.ok) return null;
    const { miles, hours, days } = result.route;
    return { miles, hours, days, wholeDays: Math.ceil(days - 1e-9), byCategory: totalsByCategory(result.route) };
  });

  /** Names of the waypoint pair that could not be connected. */
  protected readonly failure = computed(() => {
    const result = this.route.result();
    // `'failedLeg' in`: without strictNullChecks, `result.ok` does not narrow the union.
    if (!result || !('failedLeg' in result)) return null;
    const ordered = this.route.ordered();
    return { from: ordered[result.failedLeg]?.name ?? '?', to: ordered[result.failedLeg + 1]?.name ?? '?' };
  });

  protected dailyHours(category: TravelCategory): number {
    return dailyHoursFor(this.route.settings(), category);
  }

  protected setMode(category: TravelCategory, modeId: string): void {
    // A new means of travel brings its own regular day length; a manual override would be stale.
    this.route.updateCategory(category, { modeId, dailyHours: undefined });
  }

  protected setDailyHours(category: TravelCategory, hours: number | null): void {
    const regular = TRAVEL_MODE_BY_ID.get(this.route.settings()[category].modeId)?.dailyHours;
    this.route.updateCategory(category, { dailyHours: hours && hours !== regular ? hours : undefined });
  }

  protected show(place: AtlasPlace): void {
    this.view.select(place.id, { focus: true });
  }
}
