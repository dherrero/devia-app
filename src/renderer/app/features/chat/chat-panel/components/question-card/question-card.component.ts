import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import type { SafeHtml } from '@angular/platform-browser';
import { ButtonComponent, DvAiBubbleComponent, IconComponent } from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LucideCheck, LucidePlus } from '@lucide/angular';
import { joinMultiSelectValues } from '../../../../../../../shared/domain/question-ask';
import type { QuestionAskEvent, QuestionOption, QuestionPrompt } from '../../../../../../types/devia';
import { MarkdownRendererService } from '../../services/markdown-renderer.service';
import { AVATAR_BLINK, AVATAR_OPEN, AVATAR_SPEAK_FRAMES } from '../message-bubble/utils/devia-avatar';

type SelectionMap = Record<string, readonly string[]>;
type RenderQuestionPrompt = QuestionPrompt & {
  key: string;
  multiSelect: boolean;
  /** Sanitized markdown of `context` (S-64), or null when it has none / markdown is unavailable. */
  contextHtml: SafeHtml | null;
};

/**
 * Inline question card rendered above the chat input box when an agent emits an
 * AskUserQuestion tool call. When the tool input carried discrete options they
 * render as clickable pills (audit v2 · 06-question-card); clicking one submits
 * that label as the answer. With no options the user types a free-form reply in
 * the normal input bar.
 *
 * REV-TS-CLI-05-03: reads `pendingQuestion` from AppStateService via an input
 * signal rather than injecting the service so it can be tested without TestBed
 * and reused outside the chat panel. The chosen option is forwarded to the
 * parent via `(answer)` rather than calling the API directly, keeping the card
 * a pure presentational component.
 */
@Component({
  selector: 'ds-question-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DvAiBubbleComponent, IconComponent, TranslateModule],
  templateUrl: './question-card.component.html',
  styleUrl: './question-card.component.scss',
})
export class QuestionCardComponent {
  private readonly markdown = inject(MarkdownRendererService);
  private readonly translate = inject(TranslateService);
  readonly avatarOpenSrc = AVATAR_OPEN;
  readonly avatarBlinkSrc = AVATAR_BLINK;
  readonly avatarSpeakFrames = AVATAR_SPEAK_FRAMES;
  readonly LucidePlus = LucidePlus;
  readonly LucideCheck = LucideCheck;
  /** Null or the current pending question for the selected project. */
  readonly question = input<QuestionAskEvent | null>(null);
  /** Emitted with the chosen option label when the user clicks an option pill. */
  readonly answer = output<string>();
  /** Emitted when the user wants to type a free-form answer (focuses the composer). */
  readonly freeform = output<void>();
  protected readonly selected = signal<SelectionMap>({});

  protected readonly prompts = computed<RenderQuestionPrompt[]>(() => {
    const question = this.question();
    if (!question) return [];
    const source = question.questions?.length
      ? question.questions
      : [{ id: 'q1', question: question.question, ...(question.options ? { options: question.options } : {}) }];
    return source.map((prompt, index) => {
      const key = `${question.toolUseId}:${prompt.id ?? index}`;
      const rendered = prompt.context ? this.markdown.render(`question:${key}`, prompt.context) : null;
      // A lone question that shows something to approve (context) but carries no options
      // would leave the user with only "write your own" (S-66): offer approve / keep planning.
      const needsDefaults = source.length === 1 && !!prompt.context && !prompt.options?.length;
      return {
        ...prompt,
        ...(needsDefaults && {
          options: [
            { label: this.translate.instant('question_card.default_approve') as string },
            { label: this.translate.instant('question_card.default_keep_planning') as string },
          ],
        }),
        key,
        multiSelect: prompt.multiSelect === true,
        contextHtml: rendered && !rendered.plainTextFallback ? rendered.html : null,
      };
    });
  });

  protected readonly requiresSubmit = computed(() =>
    this.prompts().length > 1 || this.prompts().some((prompt) => prompt.multiSelect),
  );

  protected readonly canSubmit = computed(() => {
    const promptsWithOptions = this.prompts().filter((prompt) => (prompt.options?.length ?? 0) > 0);
    if (promptsWithOptions.length === 0) return false;
    return promptsWithOptions.every((prompt) => (this.selected()[prompt.key]?.length ?? 0) > 0);
  });

  protected selectOption(prompt: RenderQuestionPrompt, option: QuestionOption): void {
    if (!this.requiresSubmit()) {
      this.answer.emit(option.label);
      return;
    }

    this.selected.update((current) => {
      const existing = current[prompt.key] ?? [];
      const next = prompt.multiSelect
        ? existing.includes(option.label)
          ? existing.filter((value) => value !== option.label)
          : [...existing, option.label]
        : [option.label];
      return { ...current, [prompt.key]: next };
    });
  }

  protected isSelected(prompt: RenderQuestionPrompt, option: QuestionOption): boolean {
    return (this.selected()[prompt.key] ?? []).includes(option.label);
  }

  protected submitSelections(): void {
    if (!this.canSubmit()) return;
    const lines = this.prompts()
      .map((prompt) => {
        const values = this.selected()[prompt.key] ?? [];
        if (values.length === 0) return null;
        const label = prompt.header ?? prompt.question;
        return `${label}: ${joinMultiSelectValues(values)}`;
      })
      .filter((line): line is string => line !== null);
    if (lines.length === 0) return;
    this.answer.emit(lines.length === 1 ? lines[0] : lines.join('\n'));
  }
}
