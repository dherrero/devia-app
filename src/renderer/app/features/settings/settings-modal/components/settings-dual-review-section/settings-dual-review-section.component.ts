import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { ButtonToggleGroupComponent } from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import type { DualReviewMode } from '../../../../../../../shared/domain/dual-review';
import type { DetectedAgentView } from '../../../../../../types/devia';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';

export type DualReviewStatus = 'idle' | 'same_agent' | 'error';

/**
 * Settings › Execution › Cross-agent › Dual review (S-69). Per project and
 * applied on the spot through its own IPC, because the next run reads it from
 * the main process. Reviewers left on "automatic" are chosen by Devia.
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

  readonly mode = signal<DualReviewMode>('sensitive');
  /** Slot 0 and 1; an empty string is "automatic". */
  private readonly slots = signal<[string, string]>(['', '']);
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
      if (project) void this.load(project);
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
    const value = await this.api.getDualReview(project);
    this.mode.set(value.mode);
    const [a = '', b = ''] = value.reviewers ?? [];
    this.slots.set([a, b]);
    this.status.set('idle');
  }

  async setMode(mode: DualReviewMode): Promise<void> {
    this.mode.set(mode);
    await this.save();
  }

  async setReviewer(index: 0 | 1, agentId: string): Promise<void> {
    const other = this.slots()[index === 0 ? 1 : 0];
    if (agentId !== '' && agentId === other) {
      this.status.set('same_agent');
      return;
    }
    this.slots.update(([a, b]) => (index === 0 ? [agentId, b] : [a, agentId]));
    await this.save();
  }

  private async save(): Promise<void> {
    const project = this.project();
    if (!project) return;
    const reviewers = this.reviewers();
    const res = await this.api.setDualReview(project, {
      mode: this.mode(),
      ...(reviewers.length > 0 && { reviewers }),
    });
    this.status.set(res.ok ? 'idle' : 'error');
  }
}
