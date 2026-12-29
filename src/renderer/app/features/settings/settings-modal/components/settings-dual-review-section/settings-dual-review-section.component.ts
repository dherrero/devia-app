import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ButtonToggleGroupComponent } from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import type { DualReviewMode } from '../../../../../../../shared/domain/dual-review';
import type { DetectedAgentView } from '../../../../../../types/devia';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { ProjectDrafts, type DualDraft } from '../../project-drafts.service';

export type DualReviewStatus = 'idle' | 'same_agent';

/**
 * Settings › Execution › Cross-agent › Dual review (S-69). Per project; edits
 * are a draft that the dialog's Save button writes. Reviewers left on
 * "automatic" are chosen by Devia.
 */
@Component({
  selector: 'ds-settings-dual-review-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonToggleGroupComponent, TranslateModule],
  templateUrl: './settings-dual-review-section.component.html',
  styleUrl: './settings-dual-review-section.component.scss',
})
export class SettingsDualReviewSectionComponent {
  readonly project = input('');
  readonly agents = input<DetectedAgentView[]>([]);

  private readonly api = inject(ElectronApiService);
  private readonly translate = inject(TranslateService);
  private readonly i18n = inject(I18nService);

  private readonly drafts = inject(ProjectDrafts);

  private readonly value = computed<DualDraft>(() =>
    this.drafts.dual(this.project()) ?? { mode: 'sensitive', slots: ['', ''] });
  readonly mode = computed(() => this.value().mode);
  private readonly slots = computed(() => this.value().slots);
  readonly status = signal<DualReviewStatus>('idle');

  readonly reviewers = computed(() => this.slots().filter((id) => id !== ''));
  readonly options = computed(() => this.agents().filter((a) => a.selectable));
  readonly modeItems = computed(() => {
    this.i18n.currentLanguage();
    return (['off', 'sensitive', 'always'] as const).map((id) => ({
      id,
      label: this.translate.instant(`modals.settings.dual_review_mode_${id}`),
    }));
  });

  constructor() {
    effect(() => {
      const project = this.project();
      if (project) void untracked(() => this.load(project));
    });
  }

  /** What a selector may show: every selectable agent except the one the other holds. */
  optionsFor(index: 0 | 1): DetectedAgentView[] {
    const other = this.slots()[index === 0 ? 1 : 0];
    return this.options().filter((a) => a.id !== other);
  }

  slot(index: 0 | 1): string {
    return this.slots()[index];
  }

  private async load(project: string): Promise<void> {
    this.status.set('idle');
    this.drafts.loadDual(project, await this.api.getDualReview(project));
  }

  setMode(mode: DualReviewMode): void {
    this.status.set('idle');
    this.drafts.editDual(this.project(), { mode, slots: this.slots() });
  }

  setReviewer(index: 0 | 1, agentId: string): void {
    const [a, b] = this.slots();
    if (agentId !== '' && agentId === (index === 0 ? b : a)) {
      this.status.set('same_agent');
      return;
    }
    this.status.set('idle');
    this.drafts.editDual(this.project(), { mode: this.mode(), slots: index === 0 ? [agentId, b] : [a, agentId] });
  }
}
