import type { QuestionAskEvent, QuestionPrompt } from '../contracts/events';
import type { CancelReason } from './agent-event';
import { normalizeAskUserQuestionInput } from './question-ask';
import { normalizeRequestReviewInput, type UiToolName } from './ui-tools';

/**
 * A blocking card (question, confirm, pick, plan approval, review) whose run was
 * stopped by `question_timeout` before the user answered. The agent is gone, the
 * card stays: answering it resumes the agent's session with the answer as a
 * message (S-75). Persisted in the thread as a `kind: 'pending_card'` message, so
 * `PersistedSession.messages` carries it without any contract change.
 */
export type OrphanCardStatus = 'open' | 'answered' | 'dismissed';

export interface OrphanCard {
  kind: 'pending_card';
  id: string;
  callId: string;
  tool: UiToolName;
  /** The tool input exactly as the card was drawn from (already normalised in main). */
  input: unknown;
  /** One-line text of what was asked, used to frame the late answer. */
  question: string;
  status: OrphanCardStatus;
  createdAt: number;
}

const STATUSES: readonly string[] = ['open', 'answered', 'dismissed'];

export function isOrphanCard(v: unknown): v is OrphanCard {
  if (v === null || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return (
    o['kind'] === 'pending_card' &&
    typeof o['id'] === 'string' &&
    typeof o['callId'] === 'string' &&
    typeof o['tool'] === 'string' &&
    typeof o['question'] === 'string' &&
    typeof o['status'] === 'string' &&
    STATUSES.includes(o['status'])
  );
}

/**
 * Whether a run that ended with blocking cards still unanswered leaves them as
 * orphans (S-81). Only a deliberate stop by the user (Stop, /stop, reset, closing
 * the pane) or a guard closes them: any other end — the question timeout, idle,
 * the MCP tool timeout of a card shown on desktop AND Telegram, a plain exit —
 * is a broken turn, and answering later just continues the session.
 */
export function shouldOrphanOnEnd(cancelReason: CancelReason | undefined): boolean {
  return cancelReason !== 'user' && cancelReason !== 'guard';
}

/** A wait asks nothing: once its run is over there is no question left to answer. */
export function canOrphan(tool: UiToolName): boolean {
  return tool !== 'wait';
}

export function openOrphanCards(messages: readonly unknown[]): OrphanCard[] {
  return messages.filter(isOrphanCard).filter((c) => c.status === 'open');
}

export interface OrphanFrameLabels {
  /** Start of the framed reply, in the UI language. */
  prefix: string;
  /** Appended to a `confirm` reply: the action is asked again from a new turn. */
  confirmNote: string;
}

/** The message sent to the resumed session: `<prefix> «<question>»: <answer>`. */
export function frameOrphanAnswer(card: OrphanCard, answer: string, labels: OrphanFrameLabels): string {
  const base = `${labels.prefix} «${card.question}»: ${answer}`;
  return card.tool === 'confirm' ? `${base}\n\n${labels.confirmNote}` : base;
}

const QUESTION_FIELDS = ['action', 'question', 'title', 'prompt', 'message', 'summary', 'intro'] as const;

/** What a tool card asked, in one line: its first readable text field, else the tool name. */
export function orphanQuestionText(tool: UiToolName, input: unknown): string {
  if (input !== null && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const field of QUESTION_FIELDS) {
      const value = obj[field];
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
    }
  }
  return tool;
}

export interface OrphanQuestionLabels {
  /** `confirm` answers, in the UI language. */
  yes: string;
  no: string;
  /** Appended to a plan: the agent was left in plan mode and cannot write until the mode changes. */
  planHint: string;
  /** Heading of a review card, and the one-tap "accept the changes" option. */
  reviewTitle: string;
  reviewOk: string;
}

/**
 * An orphaned card in the shape the question card draws (S-75): one component
 * serves every tool. Questions and plans keep their own text; a confirm shows
 * its whole action so a late "yes" is an informed one.
 */
export function orphanToQuestionEvent(card: OrphanCard, project: string, labels: OrphanQuestionLabels): QuestionAskEvent {
  const base = { project, toolUseId: card.callId };
  const input = (card.input !== null && typeof card.input === 'object' ? card.input : {}) as Record<string, unknown>;
  const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

  if (card.tool === 'ask_user') {
    const n = normalizeAskUserQuestionInput(card.input);
    return { ...base, question: n.question, ...(n.options && { options: n.options }), questions: n.questions };
  }

  let prompt: QuestionPrompt;
  if (card.tool === 'confirm') {
    const detail = text(input['detail']);
    prompt = {
      id: 'q1',
      question: card.question,
      context: ['```', text(input['action']) || card.question, '```', ...(detail ? ['', detail] : [])].join('\n'),
      options: [{ label: labels.yes }, { label: labels.no }],
    };
  } else if (card.tool === 'request_review') {
    // The stored `question` is the intro (or, on older cards, the tool name): the card gets a heading.
    const { intro, paths } = normalizeRequestReviewInput(card.input);
    const context = [intro, paths?.map((p) => `- \`${p}\``).join('\n')].filter(Boolean).join('\n\n');
    prompt = { id: 'q1', question: labels.reviewTitle, ...(context && { context }), options: [{ label: labels.reviewOk }] };
  } else if (card.tool === 'plan_approve') {
    prompt = { id: 'q1', question: card.question, context: `${text(input['plan'])}\n\n_${labels.planHint}_` };
  } else {
    prompt = { id: 'q1', question: card.question };
  }
  return { ...base, question: prompt.question, questions: [prompt] };
}
