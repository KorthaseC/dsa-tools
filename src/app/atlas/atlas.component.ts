import { afterNextRender, ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ProgressSpinnerModule } from 'primeng/progressspinner';
import { PageIntroComponent } from '../shared/page-intro/page-intro.component';
import { AtlasStateService } from './atlas-state.service';
import { AtlasWorkspaceComponent } from './atlas-workspace.component';
import { AtlasImportComponent } from './import/atlas-import.component';

/**
 * Aventurien route planner. The page is prerendered with its intro only; whether the user has
 * imported atlas data is checked in the browser, after the first render.
 */
@Component({
  selector: 'app-atlas',
  imports: [PageIntroComponent, ProgressSpinnerModule, AtlasImportComponent, AtlasWorkspaceComponent],
  templateUrl: './atlas.component.html',
  styleUrl: './atlas.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class AtlasComponent {
  protected readonly state = inject(AtlasStateService);

  constructor() {
    afterNextRender(() => void this.state.load());
  }
}
