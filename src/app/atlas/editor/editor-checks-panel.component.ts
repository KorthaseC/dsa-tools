import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { AtlasEditorStore } from './atlas-editor.store';
import { Finding, FINDING_GROUPS } from './check-network';

/** Long groups (e.g. the ~300 places without a way) are cut to this many lines. */
const GROUP_LIMIT = 60;

/** The network check, grouped by kind, most urgent first; every line leads to its spot. */
@Component({
  selector: 'app-editor-checks-panel',
  imports: [ButtonModule],
  template: `
    <h2 class="section-label mb-2">Prüfung</h2>
    @for (group of groups(); track group.kind) {
      <details class="editor-group" [class]="'editor-group--' + group.severity" [open]="group.severity === 'error'">
        <summary>
          {{ group.title }} <span class="editor-group__count">{{ group.findings.length }}</span>
        </summary>
        <ul class="editor-list">
          @for (finding of group.findings.slice(0, limit); track $index) {
            <li>
              <button type="button" class="editor-list__link" (click)="show(finding)">{{ finding.text }}</button>
              @if (finding.fix; as fix) {
                <button pButton type="button" size="small" text (click)="store.apply(fix.op)">{{ fix.label }}</button>
              }
            </li>
          }
          @if (group.findings.length > limit) {
            <li class="editor-note">… und {{ group.findings.length - limit }} weitere</li>
          }
        </ul>
      </details>
    } @empty {
      <p class="editor-note">Keine Auffälligkeiten.</p>
    }
  `,
  styleUrl: './editor-panel.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class EditorChecksPanelComponent {
  protected readonly store = inject(AtlasEditorStore);
  protected readonly limit = GROUP_LIMIT;

  protected readonly groups = computed(() => {
    const findings = this.store.findings();
    return FINDING_GROUPS.map((group) => ({ ...group, findings: findings.filter((f) => f.kind === group.kind) })).filter((g) => g.findings.length);
  });

  protected show(finding: Finding): void {
    this.store.select(finding.target, { focus: true });
  }
}
