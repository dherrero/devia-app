import type { UiToolName } from './ui-tools';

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
