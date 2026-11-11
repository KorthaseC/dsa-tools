import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AtlasRouteService } from '../atlas-route.service';
import { AtlasStateService } from '../atlas-state.service';
import { AtlasViewService } from '../atlas-view.service';
import { distanceToLine } from '../geo/nearby';
import { courseNodes, sectionPoints } from '../geo/way-course';
import { AtlasPlace, WayType } from '../models/atlas.models';
import { dailyHoursFor } from '../routing/route-planner';
import { formatDays, formatHours, formatMiles } from '../routing/route-summary';
import { TRAVEL_MODE_BY_ID, WAY_MODIFIERS, wayCategory } from '../routing/travel-modes.const';

const WAY_TITLES: Readonly<Record<WayType, string>> = {
  r: 'Reichsstraße',
  l: 'Landstraße',
  s: 'Weg',
  f: 'Flusslauf',
  fr: 'Flusslauf',
  m: 'Seeweg',
};

/** Long place lists are cut to this many names. */
const PLACE_LIMIT = 24;
/** Named waters within this many map pixels of a river course are offered. */
const NEARBY_WATER = 150;

interface TravelTime {
  label: string;
  hours: number;
  days: number;
}

/**
 * The way picked on the map: its whole course, the places on it and how long the party takes for
 * it. The module's ways have no names; rivers only get nearby named waters as a hint.
 */
@Component({
  selector: 'app-way-details',
  imports: [ButtonModule],
  templateUrl: './way-details.component.html',
  styleUrl: './detail-card.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class WayDetailsComponent {
  private readonly atlas = inject(AtlasStateService);
  private readonly route = inject(AtlasRouteService);
  protected readonly view = inject(AtlasViewService);

  protected readonly course = this.view.selectedWay;
  protected readonly placeLimit = PLACE_LIMIT;
  protected readonly format = { miles: formatMiles, hours: formatHours, days: formatDays };

  protected readonly title = computed(() => WAY_TITLES[this.course()?.way ?? 's']);

  /** Named places along the course, in course order. */
  protected readonly places = computed(() => {
    const course = this.course();
    if (!course) return [];
    return courseNodes(course)
      .map((id) => this.view.placeById().get(id))
      .filter((p): p is AtlasPlace => !!p && p.searchable && p.type !== 'w');
  });

  /** The clicked stretch, named after the nearest places on either side. */
  protected readonly clicked = computed(() => {
    const course = this.course();
    if (!course || course.sections.length < 2) return null;
    const nodes = courseNodes(course);
    const named = (i: number) => {
      const place = this.view.placeById().get(nodes[i]);
      return place?.searchable && place.type !== 'w' ? place.name : null;
    };
    let from = '–';
    for (let i = course.selected; i >= 0 && from === '–'; i--) from = named(i) ?? '–';
    let to = '–';
    for (let i = course.selected + 1; i < nodes.length && to === '–'; i++) to = named(i) ?? '–';
    return { from, to, miles: course.sections[course.selected].length * this.milesPerPixel() };
  });

  private readonly milesPerPixel = computed(() => this.atlas.graph()?.milesPerPixel ?? 0);
  protected readonly miles = computed(() => (this.course()?.length ?? 0) * this.milesPerPixel());

  /** Time for the whole course with the means of travel chosen in the route panel. */
  protected readonly travel = computed<TravelTime[]>(() => {
    const course = this.course();
    if (!course) return [];
    const settings = this.route.settings();
    const category = wayCategory(course.way);
    const mode = TRAVEL_MODE_BY_ID.get(settings[category].modeId);
    if (!mode) return [];
    const time = (label: string, way: WayType): TravelTime => {
      const hours = this.miles() / (mode.speed * WAY_MODIFIERS[way]);
      return { label, hours, days: hours / dailyHoursFor(settings, category) };
    };
    return course.way === 'f'
      ? [time(`${mode.label}, stromabwärts`, 'f'), time(`${mode.label}, stromaufwärts`, 'fr')]
      : [time(mode.label, course.way)];
  });

  /** Rivers: named waters close to the course — a hint, as the module does not name its river ways. */
  protected readonly nearbyWaters = computed(() => {
    const course = this.course();
    const graph = this.atlas.graph();
    if (course?.way !== 'f' || !graph) return [];
    const line = sectionPoints(graph, course.sections);
    return (this.atlas.dataset()?.places ?? [])
      .filter((p) => p.type === 'w' && p.searchable)
      .map((place) => ({ place, distance: distanceToLine(line, place, NEARBY_WATER) }))
      .filter((w) => w.distance < NEARBY_WATER)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 4)
      .map((w) => w.place);
  });

  protected show(): void {
    const course = this.course();
    const graph = this.atlas.graph();
    if (course && graph) this.view.focus(sectionPoints(graph, course.sections));
  }

  protected pick(place: AtlasPlace): void {
    this.view.select(place.id, { focus: true });
  }
}
