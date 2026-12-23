import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { orphanToQuestionEvent, type OrphanCard } from '../../../../../../../shared/domain/orphan-card';
import type { PlanApproveResult } from '../../../../../../../shared/domain/ui-tools';
import { UiPlanCardComponent } from '../../../ui-tools/cards/ui-plan-card.component';
import { QuestionCardComponent } from '../question-card/question-card.component';

/**
 * A blocking card whose agent was stopped by `question_timeout` (S-75). It stays
 * answerable: the answer resumes the agent's session. The question itself is
 * drawn by `ds-question-card`, so every tool reuses one set of buttons and
 * markdown; this wrapper only adds what is true of an orphan.
 */
@Component({
  selector: 'ds-orphan-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QuestionCardComponent, UiPlanCardComponent, TranslateModule],
  templateUrl: './orphan-card.component.html',
  styleUrl: './orphan-card.component.scss',
})
export class OrphanCardComponent {
  private readonly translate = inject(TranslateService);

  readonly card = input.required<OrphanCard>();
  /** Session key the card belongs to. */
  readonly project = input.required<string>();
  /** False when the thread holds no native agent session id: answering starts a fresh conversation. */
  readonly resumable = input(true);

  /** The chosen option or typed answer. */
  readonly answer = output<string>();
  /** The user wants to type the answer in the composer. */
  readonly freeform = output<void>();
  /** S-81: the user decided the orphaned plan (the same decisions as the live plan card). */
  readonly planDecided = output<PlanApproveResult>();
  /** S-102: the user wants to review the diff of an orphaned review. */
  readonly openReview = output<void>();
  /** Discard the card without telling the agent. */
  readonly dismiss = output<void>();

  protected readonly question = computed(() =>
    orphanToQuestionEvent(this.card(), this.project(), {
      yes: this.translate.instant('orphan_card.confirm_yes') as string,
      no: this.translate.instant('orphan_card.confirm_no') as string,
      planHint: this.translate.instant('orphan_card.plan_hint') as string,
      reviewTitle: this.translate.instant('orphan_card.review_title') as string,
      reviewOk: this.translate.instant('orphan_card.review_ok') as string,
    }),
  );

  protected readonly isPlan = computed(() => this.card().tool === 'plan_approve');

  protected readonly isReview = computed(() => this.card().tool === 'request_review');

  protected readonly isConfirm = computed(() => this.card().tool === 'confirm');
}
