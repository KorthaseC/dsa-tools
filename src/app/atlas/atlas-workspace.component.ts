import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AtlasRouteService } from './atlas-route.service';
import { AtlasViewService } from './atlas-view.service';
import { AtlasMapComponent } from './map/atlas-map.component';
import { AtlasPlace } from './models/atlas.models';
import { DataPanelComponent } from './panels/data-panel.component';
import { LayerPanelComponent } from './panels/layer-panel.component';
import { PlaceDetailsComponent } from './panels/place-details.component';
import { PlaceSearchComponent } from './panels/place-search.component';
import { PointDetailsComponent } from './panels/point-details.component';
import { RoutePanelComponent } from './panels/route-panel.component';
import { WayDetailsComponent } from './panels/way-details.component';

/** Map plus sidebar, shown once atlas data is imported. */
@Component({
  selector: 'app-atlas-workspace',
  imports: [
    ButtonModule,
    AtlasMapComponent,
    LayerPanelComponent,
    PlaceSearchComponent,
    PlaceDetailsComponent,
    WayDetailsComponent,
    PointDetailsComponent,
    RoutePanelComponent,
    DataPanelComponent,
  ],
  templateUrl: './atlas-workspace.component.html',
  styleUrl: './atlas-workspace.component.scss',
  providers: [AtlasViewService, AtlasRouteService],
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class AtlasWorkspaceComponent {
  protected readonly view = inject(AtlasViewService);
  protected readonly route = inject(AtlasRouteService);

  protected onSearch(place: AtlasPlace): void {
    this.view.select(place.id, { focus: true });
  }
}
