import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { SafeHtml } from '@angular/platform-browser';
import { IconComponent } from '@devia/ui';
import { TranslateModule } from '@ngx-translate/core';
import { LucideCheck } from '@lucide/angular';
import type { ToolCallRecord } from '../../../../../../../shared/domain/chat';
import {
  normalizeAskUserQuestionInput,
  resolveAskUserQuestionAnswers,
  splitMultiSelectAnswer,
} from '../../../../../../../shared/domain/question-ask';
import { MarkdownRendererService } from '../../services/markdown-renderer.service';

interface AnsweredOption {
  label: string;
  selected: boolean;
}

interface AnsweredPrompt {
  key: string;
  header: string | null;
  question: string;
  /** What was shown to approve (S-64); folded in the record. */
  context: string | null;
  /** Sanitized markdown of `context`, or null to fall back to plain text. */
  contextHtml: SafeHtml | null;
  options: AnsweredOption[];
  /** The answer text when it matches no option (free-form reply). */
  freeAnswer: string | null;
  /** No answer survived for this prompt (e.g. a Claude session saved before the answer was recorded). */
  unrecorded: boolean;
}

/**
 * Read-only record of an answered AskUserQuestion, rendered inline in the
 * assistant bubble's content flow. The interactive card
 * (`QuestionCardComponent`) owns the question only while it is pending; once
 * answered, the transcript keeps the question and the user's selection here —
 * the answer never appears as a user message.
 *
 * The selection is derived from the tool call's `result` (Claude's canned
 * `"question"="answer"` sentence, or the raw answer Devia wrote for other
 * agents), so it survives reloads via the persisted event log.
 */
@Component({
  selector: 'ds-question-answered-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TranslateModule],
  templateUrl: './question-answered-card.component.html',
  styleUrl: './question-answered-card.component.scss',
})
export class QuestionAnsweredCardComponent {
  private readonly markdown = inject(MarkdownRendererService);
  readonly LucideCheck = LucideCheck;

  readonly toolCall = input.required<ToolCallRecord>();

  protected readonly prompts = computed<AnsweredPrompt[]>(() => {
    const tc = this.toolCall();
    const normalized = normalizeAskUserQuestionInput(tc.input);
    const answers = resolveAskUserQuestionAnswers(normalized.questions, tc.result ?? '');
    return normalized.questions.map((prompt, index) => {
      const answer = (answers[prompt.question] ?? '').trim();
      // Multi-select answers arrive joined; match the known labels longest-first so labels
      // that contain commas still resolve (T-650).
      const labels = (prompt.options ?? []).map((opt) => opt.label);
      const split = splitMultiSelectAnswer(answer, labels);
      const options: AnsweredOption[] = (prompt.options ?? []).map((opt) => ({
        label: opt.label,
        selected: answer.length > 0 && split.selected.includes(opt.label),
      }));
      const matched = options.some((opt) => opt.selected);
      const key = `${tc.id}:${prompt.id ?? index}`;
      const rendered = prompt.context ? this.markdown.render(`answered:${key}`, prompt.context) : null;
      return {
        key,
        header: prompt.header ?? null,
        question: prompt.question,
        context: prompt.context ?? null,
        contextHtml: rendered && !rendered.plainTextFallback ? rendered.html : null,
        options,
        freeAnswer: answer && !matched ? answer : split.rest || null,
        unrecorded: answer.length === 0,
      };
    });
  });
}
