import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { SelectModule } from 'primeng/select';
import { AtlasStateService } from '../atlas-state.service';
import { AreaOverlay, AtlasViewService } from '../atlas-view.service';
import { AREA_KIND_LABELS, AREA_KIND_ORDER } from '../geo/areas';
import { AREA_COLORS } from '../map/map-styles';

const ERA_KINDS = new Set<AreaOverlay>(['political', 'provinz', 'grafschaft', 'baronie']);

/** Floating panel over the map: which layers are shown. */
@Component({
  selector: 'app-layer-panel',
  imports: [FormsModule, ButtonModule, CheckboxModule, SelectModule],
  templateUrl: './layer-panel.component.html',
  styleUrl: './layer-panel.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class LayerPanelComponent {
  private readonly atlas = inject(AtlasStateService);
  protected readonly view = inject(AtlasViewService);

  protected readonly open = signal(false);

  protected readonly hasOverlay = computed(() => {
    const ids = new Set(this.atlas.meta()?.tileLayers.map((l) => l.id));
    return { terrainNames: ids.has('terrainNames'), waterNames: ids.has('waterNames') };
  });

  /** Only kinds the import actually contains (e.g. no Baronien layer for a past era). */
  protected readonly areaOptions = computed(() => {
    const available = new Set(this.atlas.dataset()?.areaLayers.map((l) => l.kind));
    return [
      { label: 'Keine', value: 'none' as AreaOverlay },
      ...AREA_KIND_ORDER.filter((k) => available.has(k)).map((k) => ({ label: pluralLabel(k), value: k as AreaOverlay })),
    ];
  });

  protected readonly eraOptions = computed(() => (this.atlas.dataset()?.eras ?? []).map((e) => ({ label: e.label, value: e.key })));
  protected readonly showEra = computed(() => ERA_KINDS.has(this.view.areaOverlay()) && this.eraOptions().length > 1);
  protected readonly overlayColor = computed(() => {
    const kind = this.view.areaOverlay();
    return kind === 'none' ? null : AREA_COLORS[kind];
  });
}

function pluralLabel(kind: keyof typeof AREA_KIND_LABELS): string {
  const plural: Record<string, string> = {
    political: 'Reiche',
    provinz: 'Provinzen',
    grafschaft: 'Grafschaften',
    baronie: 'Baronien',
    region: 'Großregionen',
    subregion: 'Regionen',
    sea: 'Meere',
  };
  return plural[kind] ?? AREA_KIND_LABELS[kind];
}
