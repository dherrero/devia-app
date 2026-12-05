import { ChangeDetectionStrategy, Component, computed, inject, input, model } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { FormsModule } from '@angular/forms';
import { CheckboxComponent } from '@devia/ui';

import type { AuditFinding } from '../../../../../shared/domain/install-audit';

export interface AuditGroup {
  label: string;
  findings: AuditFinding[];
}

/**
 * The findings of an install audit (S-72). Presentational: it shows what the
 * scanner found (never the content that matched) and collects the ids of the
 * severe findings the user acknowledges. Everything is rendered as text.
 */
@Component({
  selector: 'ds-audit-findings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, CheckboxComponent, TranslateModule],
  templateUrl: './audit-findings.component.html',
  styleUrl: './audit-findings.component.scss',
})
export class AuditFindingsComponent {
  private readonly translate = inject(TranslateService);

  readonly groups = input.required<AuditGroup[]>();
  /** Ids of the severe findings the user ticked. Two-way with the host. */
  readonly acknowledged = model<ReadonlySet<string>>(new Set<string>());

  /** Info findings are only counted by the scanner; the user sees warnings and serious ones. */
  readonly visible = computed(() =>
    this.groups()
      .map((g) => ({ label: g.label, findings: g.findings.filter((f) => f.level !== 'info') }))
      .filter((g) => g.findings.length > 0),
  );

  ruleText(ruleId: string): string {
    const key = `modals.install_audit.rule_${ruleId.replace(/[^a-z0-9]+/gi, '_')}`;
    const text = this.translate.instant(key) as string;
    return text === key ? (this.translate.instant('modals.install_audit.rule_unknown') as string) : text;
  }

  isAcknowledged(id: string): boolean {
    return this.acknowledged().has(id);
  }

  toggle(id: string): void {
    const next = new Set(this.acknowledged());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.acknowledged.set(next);
  }
}
