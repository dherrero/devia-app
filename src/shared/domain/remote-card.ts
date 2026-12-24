/**
 * A blocking UI-tool card as a REMOTE chat (Telegram) shows it.
 *
 * The desktop draws these cards itself; a remote user cannot, so the run's
 * question is published as a `RemoteCard`: one or more steps, each with the
 * options a button can carry. Each option already holds the text the agent gets
 * back as the tool result (`answer`), so a tap needs no further translation and
 * the answer is the same one the desktop card would have produced.
 *
 * Pure: shared by the main process and tests, no Node, no Electron.
 */
import { MAIN_AGENT, type AssignQuestion } from './cross-agent';
import type { Translate } from './language';
import { normalizeAskUserQuestionInput } from './question-ask';
import {
  renderConfirmResult,
  renderPlanApproveResult,
  renderRequestReviewResult,
  type ConfirmInput,
  type PlanApproveInput,
  type RequestReviewInput,
  type UiToolName,
} from './ui-tools';

export interface RemoteCardOption {
  /** What the button says. */
  label: string;
  description?: string;
  /** What goes back to the agent when this option is chosen. */
  answer: string;
}

export interface RemoteCardStep {
  header?: string;
  question: string;
  options: RemoteCardOption[];
  multiSelect: boolean;
  /** Offers a free-text "Otra…" answer. */
  other: boolean;
  /**
   * S-83: typed text is not the answer itself but a comment on this decision
   * (a plan card: "keep planning" plus what to change; a review: the comments).
   * See `renderOtherAnswer`.
   */
  otherAs?: 'keep_planning' | 'review_comments';
}

export interface RemoteCard {
  tool: UiToolName;
  steps: RemoteCardStep[];
  /** S-83: the plan behind a plan card, so an orphaned approval can start the run on its own. */
  plan?: PlanApproveInput;
}

/** Tools whose card a remote chat can answer on its own. */
export const REMOTE_CARD_TOOLS: readonly UiToolName[] = ['ask_user', 'confirm', 'assign_agents', 'plan_approve', 'request_review'];

export function isRemoteCardTool(tool: UiToolName): boolean {
  return REMOTE_CARD_TOOLS.includes(tool);
}

/** `ask_user`: every question the agent asked, as one step each. */
export function buildAskUserCard(input: unknown): RemoteCard {
  const normalized = normalizeAskUserQuestionInput(input);
  const steps = normalized.questions.map((q): RemoteCardStep => {
    const options = (q.options ?? []).map((o): RemoteCardOption => ({
      label: o.label,
      ...(o.description !== undefined && { description: o.description }),
      answer: o.label,
    }));
    return {
      ...(q.header !== undefined && { header: q.header }),
      question: q.question,
      options,
      multiSelect: q.multiSelect === true && options.length > 0,
      // A question with no options is answered by typing, so "Otra…" is the only way.
      other: true,
    };
  });
  return { tool: 'ask_user', steps };
}

/**
 * `confirm`: yes / no, plus "always" only when the desktop card offers it. The
 * answers are the exact strings `renderConfirmResult` produces, so the audit
 * log and the "always" grant read them the way they read a desktop answer.
 */
export function buildConfirmCard(input: ConfirmInput, canAlways: boolean, t: Translate): RemoteCard {
  const options: RemoteCardOption[] = [
    { label: t('telegram.card.yes'), answer: renderConfirmResult({ decision: 'yes' }) },
    ...(canAlways ? [{ label: t('telegram.card.always'), answer: renderConfirmResult({ decision: 'always' }) }] : []),
    { label: t('telegram.card.no'), answer: renderConfirmResult({ decision: 'no' }) },
  ];
  const detail = input.detail ? `\n${input.detail}` : '';
  const warning = input.danger === true ? '⚠️ ' : '';
  return {
    tool: 'confirm',
    steps: [{ question: `${warning}${input.action}${detail}`, options, multiSelect: false, other: false }],
  };
}

/** A chat message holds 4096 characters; the keyboard and the header need room. */
export const PLAN_CARD_TEXT_LIMIT = 3200;

/**
 * `plan_approve` (S-83): the plan as text plus three taps. The answers are the
 * exact strings `renderPlanApproveResult` produces, so the agent reads them as
 * it reads a desktop decision. What the desktop does on top of the answer
 * (switch mode, queue the follow-up) is the runner's job, not the card's.
 */
export function buildPlanCard(input: PlanApproveInput, t: Translate): RemoteCard {
  const steps = (input.steps ?? []).map((s, i) => `${i + 1}. ${s.text}`).join('\n');
  const parts = [
    `📋 ${input.title}`,
    input.plan,
    ...(steps ? [`${t('telegram.card.plan_steps')}\n${steps}`] : []),
    ...(input.risks ? [t('telegram.card.plan_risks', { risks: input.risks })] : []),
  ];
  let question = parts.join('\n\n');
  if (question.length > PLAN_CARD_TEXT_LIMIT) {
    question = `${question.slice(0, PLAN_CARD_TEXT_LIMIT)}…\n\n${t('telegram.card.plan_cut')}`;
  }
  return {
    tool: 'plan_approve',
    plan: input,
    steps: [
      {
        question,
        options: [
          { label: t('telegram.card.approve'), answer: renderPlanApproveResult({ decision: 'approve_and_run' }) },
          { label: t('telegram.card.approve_yolo'), answer: renderPlanApproveResult({ decision: 'approve_and_run_yolo' }) },
          { label: t('telegram.card.keep_planning'), answer: renderPlanApproveResult({ decision: 'keep_planning' }) },
        ],
        multiSelect: false,
        other: true,
        otherAs: 'keep_planning',
      },
    ],
  };
}

/**
 * `request_review` (S-102): the chat cannot show the diff, so it gets what changed
 * and two ways out: accept it, or type the comments.
 */
export function buildReviewCard(input: RequestReviewInput, t: Translate): RemoteCard {
  const files = (input.paths ?? []).map((p) => `- ${p}`).join('\n');
  let question = [t('telegram.card.review_title'), input.intro, files].filter(Boolean).join('\n\n');
  if (question.length > PLAN_CARD_TEXT_LIMIT) {
    question = `${question.slice(0, PLAN_CARD_TEXT_LIMIT)}…\n\n${t('telegram.card.review_cut')}`;
  }
  return {
    tool: 'request_review',
    steps: [
      {
        question,
        options: [{ label: t('telegram.card.review_accept'), answer: renderRequestReviewResult({ decision: 'approve' }) }],
        multiSelect: false,
        other: true,
        otherAs: 'review_comments',
      },
    ],
  };
}

/** What a typed answer means on this step: itself, unless the step reads it as a comment. */
export function renderOtherAnswer(step: RemoteCardStep, text: string): string {
  if (step.otherAs === 'keep_planning') return renderPlanApproveResult({ decision: 'keep_planning', comment: text });
  if (step.otherAs === 'review_comments') return renderRequestReviewResult({ decision: 'send', prompt: text });
  return text;
}

/** `assign_agents`: one step per role, one button per agent. */
export function buildAssignCard(question: AssignQuestion, mainAgentId: string, t: Translate): RemoteCard {
  const steps = question.roles.map((role, index): RemoteCardStep => ({
    question: t('telegram.card.role_tasks', { role: t(`telegram.role.${role}`) }),
    options: question.options.map((o) => ({
      label: o.agentId === MAIN_AGENT ? t('telegram.card.main_agent', { agent: mainAgentId }) : o.agentId,
      answer: `${index + 1}. ${o.key}`,
    })),
    multiSelect: false,
    other: false,
  }));
  return { tool: 'assign_agents', steps };
}

/** The tool result for a finished card: the answer of each step, in order. */
export function composeRemoteAnswer(card: RemoteCard, answers: readonly string[]): string {
  if (card.tool === 'assign_agents') return answers.join('\n');
  if (answers.length <= 1 || card.steps.length <= 1) return answers[0] ?? '';
  return card.steps
    .map((step, i) => `${step.header ?? step.question}: ${answers[i] ?? ''}`)
    .join('\n');
}
