import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { PLACE_STYLES } from '../map/map-styles';
import { formatMiles } from '../routing/route-summary';
import { WAY_LABELS } from '../routing/travel-modes.const';
import { AtlasEditorStore } from './atlas-editor.store';
import { nodeLabel } from './editor-map.component';
import { EditorWay } from './network';
import { DRAWN_WAY_LABELS, DrawnWayType, EditablePlaceType, PLACE_TYPE_LABELS } from './ops';

const TYPE_OPTIONS = (Object.keys(PLACE_TYPE_LABELS) as EditablePlaceType[]).map((value) => ({ value, label: PLACE_TYPE_LABELS[value] }));
const WAY_TYPE_OPTIONS = (Object.keys(DRAWN_WAY_LABELS) as DrawnWayType[]).map((value) => ({ value, label: DRAWN_WAY_LABELS[value] }));

/** The picked node or way with its edit actions, or the form for a new place. */
@Component({
  selector: 'app-editor-selection-panel',
  imports: [FormsModule, ButtonModule, InputTextModule, SelectModule],
  templateUrl: './editor-selection-panel.component.html',
  styleUrls: ['../panels/detail-card.scss', './editor-panel.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class EditorSelectionPanelComponent {
  protected readonly store = inject(AtlasEditorStore);
  protected readonly typeOptions = TYPE_OPTIONS;
  protected readonly wayTypeOptions = WAY_TYPE_OPTIONS;
  protected readonly wayLabels = WAY_LABELS;

  protected readonly node = this.store.selectedNode;
  protected readonly way = this.store.selectedWay;

  /** Form state, reset whenever another node is picked or the data changes underneath. */
  protected readonly name = linkedSignal(() => (this.node()?.kind === 'place' ? this.node()!.place!.name : ''));
  protected readonly type = linkedSignal<EditablePlaceType | null>(() => (this.node()?.place?.type as EditablePlaceType) ?? null);
  protected readonly newName = signal('');
  protected readonly newType = signal<EditablePlaceType>('v');

  protected readonly title = computed(() => {
    const node = this.node();
    return node ? nodeLabel(node) : '';
  });
  protected readonly kindLabel = computed(() => {
    const node = this.node();
    if (!node) return '';
    if (node.kind === 'place') return PLACE_STYLES[node.place!.type].label;
    return node.kind === 'junction' ? 'Kreuzung' : 'Unbenannter Knoten – nur für Wege, nie in der Suche';
  });
  protected readonly formChanged = computed(() => {
    const place = this.node()?.place;
    if (!place) return false;
    const name = this.name().trim();
    return (!!name && name !== (place.searchable ? place.name : '')) || this.type() !== place.type;
  });
  protected readonly nodeProvenance = computed(() => {
    const node = this.node();
    if (!node) return '';
    return this.provenance(node.place ?? this.store.dataset()?.junctions.find((j) => j.id === node.id));
  });
  /** What a click at the pointer would do while a new way is drawn; `docks` when it joins the network. */
  protected readonly snapHint = computed(() => {
    const drawing = this.store.drawing();
    const target = this.store.snap();
    if (!target || drawing?.target.kind !== 'new') return null;
    const started = !!drawing.start;
    if (target.kind === 'node') return { docks: true, text: `Klick ${started ? 'endet' : 'beginnt'} in ${this.nameOf(target.node)}` };
    if (target.kind === 'way') return { docks: true, text: `Klick verbindet mit ${this.wayName(target.polyline)} (neue Kreuzung)` };
    return { docks: false, text: started ? 'Klick setzt einen Zwischenpunkt' : 'Klick beginnt auf freiem Gelände (neue Kreuzung)' };
  });

  /** The selected way's ends no longer touch its nodes. */
  protected readonly wayFix = computed(() => {
    const way = this.way();
    return way ? (this.store.findings().find((f) => f.kind === 'detached' && f.target.kind === 'way' && f.target.polyline === way.polyline)?.fix ?? null) : null;
  });

  protected save(): void {
    const node = this.node();
    const place = node?.place;
    if (!node || !place) return;
    const name = this.name().trim();
    if (name && name !== (place.searchable ? place.name : '')) this.store.apply({ type: 'place.rename', id: node.id, name });
    const type = this.type();
    if (type && type !== place.type) this.store.apply({ type: 'place.setType', id: node.id, placeType: type });
  }

  protected remove(mode: 'keepAsJunction' | 'withWays'): void {
    const node = this.node();
    if (!node) return;
    this.store.apply({ type: 'node.remove', id: node.id, mode });
    this.store.select(null);
  }

  protected drawnType(way: EditorWay): DrawnWayType {
    return way.way === 'fr' ? 'f' : way.way;
  }

  protected setWayType(way: EditorWay, type: DrawnWayType): void {
    if (type !== this.drawnType(way)) this.store.apply({ type: 'way.setType', polyline: way.polyline, way: type });
  }

  protected removeWay(way: EditorWay): void {
    this.store.apply({ type: 'way.remove', polyline: way.polyline });
    this.store.select(null);
  }

  protected create(): void {
    this.store.addPlace(this.newName(), this.newType());
    this.newName.set('');
  }

  protected cancelDraft(): void {
    this.store.draft.set(null);
    this.store.mode.set('select');
  }

  protected nameOf(id: number): string {
    const node = this.store.nodes().get(id);
    return node ? nodeLabel(node) : `#${id} (fehlt!)`;
  }

  /** e.g. „Landstraße Waldfang – Untergras“. */
  protected wayName(polyline: number): string {
    const way = this.store.ways().get(polyline);
    return way ? `${DRAWN_WAY_LABELS[this.drawnType(way)]} ${this.nameOf(way.from)} – ${this.nameOf(way.to)}` : `Weg #${polyline}`;
  }

  /** How one end of a way is tied in: the other ways at its node, or a warning for a junction that leads nowhere. */
  protected endInfo(way: EditorWay, node: number): { text: string; warn: boolean } | null {
    const edges = this.store.dataset()?.connections[node] ?? [];
    const others = new Set(edges.map((e) => e.polyline).filter((p) => p !== way.polyline)).size;
    if (others) return { text: `angeschlossen an ${others} ${others === 1 ? 'weiteren Weg' : 'weitere Wege'}`, warn: false };
    return this.store.nodes().get(node)?.kind === 'junction' ? { text: 'endet frei – an nichts angeschlossen', warn: true } : null;
  }

  protected miles(way: EditorWay): string {
    return formatMiles(way.length * (this.store.graph()?.milesPerPixel ?? 0));
  }

  protected provenance(entry: { status?: string; confidence?: number } | null | undefined): string {
    if (!entry?.status) return '–';
    return entry.status === 'verified' ? 'von Hand geprüft' : `automatisch (Sicherheit ${Math.round((entry.confidence ?? 0) * 100)} %)`;
  }

  protected showNode(id: number): void {
    this.store.select({ kind: 'node', id }, { focus: true });
  }

  protected showWay(polyline: number): void {
    this.store.select({ kind: 'way', polyline }, { focus: true });
  }
}
