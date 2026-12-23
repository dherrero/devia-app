/**
 * Cards of a remote run, drawn as inline buttons and answered by taps (S-76).
 *
 * One `PendingCard` per blocking call that is waiting for the phone: it holds
 * the card, the step being asked, what was answered so far and the message the
 * buttons live under. Everything that touches the run goes through
 * `gateway.answerTool`, exactly like the text relay it replaces, so the agent
 * gets the same tool result the desktop card would have produced.
 *
 * Safety rules, all enforced here rather than trusted from Telegram:
 *  - a tap only counts when its token is pending, comes from the message that
 *    holds that card's buttons, and names the step that is currently asked;
 *  - the card is removed BEFORE the answer is delivered, so a double tap, or a
 *    tap racing a late one, can never answer twice;
 *  - "siempre" on a confirmation is only produced by its own button.
 *
 * When the transport cannot draw buttons (not connected, or the send failed)
 * the same card is asked as numbered text and a typed number answers it.
 */
import { frameOrphanAnswer } from '../../../../shared/domain/orphan-card';
import { composeRemoteAnswer, renderOtherAnswer, type RemoteCard, type RemoteCardStep } from '../../../../shared/domain/remote-card';
import {
  buildPlanFollowUpPrompt,
  isPlanRunDecision,
  parsePlanApproveAnswer,
  type UiToolName,
} from '../../../../shared/domain/ui-tools';
import type { InlineKeyboard } from '../infrastructure/telegram-client';
import { decodeAction, newCallbackToken, renderStep } from './card-keyboard';

/** How the resolver reaches the chat. `send` resolves to the message id, or undefined when nothing was sent. */
export interface CardTransport {
  send(text: string, keyboard: InlineKeyboard): Promise<number | undefined>;
  edit(messageId: number, text: string, keyboard?: InlineKeyboard): Promise<void>;
}

/** A tap on a button, already checked to come from the authorised chat. */
export interface IncomingCallback {
  id: string;
  messageId: number;
  data: string;
  /** Stops the spinner on the button; `text` shows as a small toast. */
  answer(text?: string): Promise<void>;
}

export interface RemoteAskRequest {
  project: string;
  callId: string;
  tool: UiToolName;
  card: RemoteCard;
}

export interface CardResolverDeps {
  gateway: { answerTool(project: string, callId: string, answer: string): boolean };
  /** Absent → every card is asked as numbered text. */
  cards?: CardTransport;
  /** Plain-text message to the chat that owns `project` (the fallback and the prompts). */
  say(project: string, text: string): Promise<void>;
  /**
   * S-81: continue the project's session with `framedAnswer` as a new instruction. False when it
   * cannot start now (the project is busy). Absent → an orphaned card is simply expired.
   */
  resume?(project: string, framedAnswer: string, mode?: 'plan' | 'apply' | 'apply-yolo'): Promise<boolean>;
  /** S-81: an orphaned card was answered here; the desktop closes its copy without sending anything. */
  onOrphanAnswered?(project: string, callId: string, answer: string): void;
}

export const INACTIVE_TEXT = 'Esta pregunta ya no está activa';
export const EXPIRED_SUFFIX = '⌛ Caducada';
export const ORPHAN_NOTE = '⏸ El agente se detuvo. Tu respuesta continuará la sesión.';
export const RESUME_BUSY_TEXT = 'El agente sigue ocupado: vuelve a pulsar tu respuesta cuando termine.';
const FRAME_LABELS = {
  prefix: 'Mi respuesta a tu pregunta',
  confirmNote: 'El agente volverá a pedir esta acción desde un turno nuevo.',
};
export const ANSWERED_ON_DESKTOP_SUFFIX = '✔ Respondida en Devia';
const NEED_SELECTION_TEXT = 'Marca al menos una opción';
const TYPE_ANSWER_TEXT = '✏️ Escribe tu respuesta en el chat.';

interface PendingCard {
  token: string;
  project: string;
  callId: string;
  tool: UiToolName;
  card: RemoteCard;
  /** S-81: the run ended unanswered; a tap resumes the session instead of answering the run. */
  orphaned: boolean;
  step: number;
  answers: string[];
  labels: string[];
  selected: Set<number>;
  /** The message that holds the buttons. Absent in text mode. */
  messageId?: number;
  /** The next typed message is the answer to the current step. */
  awaitingText: boolean;
  /** No buttons were drawn: the options were written as a numbered list. */
  textMode: boolean;
}

export interface CardResolver {
  present(request: RemoteAskRequest): Promise<void>;
  handleCallback(cb: IncomingCallback): Promise<void>;
  /** A typed message answers a pending card of `project`. True when it was consumed. */
  takeText(project: string, text: string): Promise<boolean>;
  /** Whether a live (not yet orphaned) card of `project` is waiting in the chat. */
  waiting(project: string): boolean;
  /** The run ended or was stopped: its cards can no longer be answered. */
  expire(project: string): Promise<void>;
  /** S-81: the run ended without being stopped by the user: keep its cards tappable, a tap resumes the session. */
  orphan(project: string): Promise<void>;
  /** S-77: the desktop answered a card that was also here; close it without answering the run. */
  settleAnswered(project: string, callId: string): Promise<void>;
}

function numbered(step: RemoteCardStep): string {
  const options = step.options.map((o, i) => `${i + 1}. ${o.label}${o.description ? ` — ${o.description}` : ''}`);
  const how = step.options.length === 0
    ? TYPE_ANSWER_TEXT
    : step.multiSelect
      ? 'Responde con los números separados por comas (por ejemplo 1,3).'
      : step.other
        ? 'Responde con el número, o escribe tu respuesta.'
        : 'Responde con el número.';
  const head = `${step.header ? `${step.header}\n` : ''}${step.question}`;
  return options.length === 0 ? `${head}\n\n${how}` : `${head}\n\n${options.join('\n')}\n\n${how}`;
}

export function createCardResolver(deps: CardResolverDeps): CardResolver {
  const pending = new Map<string, PendingCard>();

  const stepOf = (p: PendingCard): RemoteCardStep => p.card.steps[p.step] as RemoteCardStep;

  const summary = (p: PendingCard): string => p.labels.join(' · ');

  /** Edit the card's message to show what was chosen (or that it expired), without buttons. */
  const settle = async (p: PendingCard, suffix: string): Promise<void> => {
    if (p.messageId === undefined || !deps.cards) return;
    const question = p.card.steps.length === 1 ? stepOf(p).question : p.card.steps.map((s) => s.question).join('\n');
    try {
      await deps.cards.edit(p.messageId, `${question}\n\n${suffix}`);
    } catch {
      /* the answer already went; a message that cannot be edited is cosmetic */
    }
  };

  const finish = async (p: PendingCard): Promise<void> => {
    // Removed first: nothing below may let a second tap answer the same call.
    pending.delete(p.token);
    const answer = composeRemoteAnswer(p.card, p.answers);
    if (p.orphaned && deps.resume) {
      await resumeOrphan(p, answer);
      return;
    }
    const delivered = deps.gateway.answerTool(p.project, p.callId, answer);
    if (!delivered) {
      await deps.say(p.project, 'No pude entregar tu respuesta: el agente ya no está esperando.');
      await settle(p, EXPIRED_SUFFIX);
      return;
    }
    await settle(p, `✔ ${summary(p)}`);
  };

  /** The agent is gone: the answer goes out as a new instruction on the same session. */
  const resumeOrphan = async (p: PendingCard, answer: string): Promise<void> => {
    const framed = frameOrphanAnswer(
      {
        kind: 'pending_card',
        id: `orphan-${p.callId}`,
        callId: p.callId,
        tool: p.tool,
        input: null,
        question: p.card.steps.map((s) => s.question).join(' / '),
        status: 'open',
        createdAt: Date.now(),
      },
      answer,
      FRAME_LABELS,
    );
    // S-83: an orphaned plan is not a question to answer but a decision to carry out. Approving
    // starts the execution itself (the dead run cannot), keeping planning resumes in plan mode.
    const plan = p.tool === 'plan_approve' ? parsePlanApproveAnswer(answer) : null;
    const runIt = plan !== null && isPlanRunDecision(plan.decision) && p.card.plan !== undefined;
    const yolo = plan?.decision === 'approve_and_run_yolo';
    const resumed = await (deps.resume as NonNullable<CardResolverDeps['resume']>)(
      p.project,
      runIt && p.card.plan ? buildPlanFollowUpPrompt(p.card.plan, yolo) : framed,
      ...(plan === null ? [] : [runIt ? (yolo ? 'apply-yolo' : 'apply') : 'plan'] as const),
    ).catch(() => false);
    if (resumed) {
      deps.onOrphanAnswered?.(p.project, p.callId, answer);
      await settle(p, `✔ ${summary(p)}`);
      return;
    }
    // Nothing was sent: the card comes back untouched so the user can tap again.
    p.step = 0;
    p.answers = [];
    p.labels = [];
    p.selected = new Set();
    p.awaitingText = false;
    pending.set(p.token, p);
    await deps.say(p.project, RESUME_BUSY_TEXT);
    await ask(p).catch(() => undefined);
  };

  /** Record one step's answer and either ask the next step or finish. */
  const advance = async (p: PendingCard, answer: string, label: string): Promise<void> => {
    p.answers.push(answer);
    p.labels.push(label);
    p.selected = new Set();
    p.awaitingText = false;
    if (p.step + 1 >= p.card.steps.length) {
      await finish(p);
      return;
    }
    p.step += 1;
    await ask(p);
  };

  /** Draw (or edit in) the current step. */
  const ask = async (p: PendingCard): Promise<void> => {
    const step = stepOf(p);
    if (p.textMode || !deps.cards) {
      p.textMode = true;
      p.awaitingText = true;
      await deps.say(p.project, numbered(step));
      return;
    }
    if (step.options.length === 0) {
      // Nothing to tap: the message is just the question, and the next line typed answers it.
      p.awaitingText = true;
      const { text } = renderStep(p.token, p.card, p.step);
      await deps.cards.send(`${text}\n\n${TYPE_ANSWER_TEXT}`, []).then((id) => {
        if (id !== undefined) p.messageId = id;
      });
      return;
    }
    const rendered = renderStep(p.token, p.card, p.step, p.selected);
    if (p.messageId !== undefined) {
      await deps.cards.edit(p.messageId, rendered.text, rendered.keyboard);
      return;
    }
    const id = await deps.cards.send(rendered.text, rendered.keyboard);
    if (id === undefined) {
      p.textMode = true;
      p.awaitingText = true;
      await deps.say(p.project, numbered(step));
      return;
    }
    p.messageId = id;
  };

  const present = async (request: RemoteAskRequest): Promise<void> => {
    if (request.card.steps.length === 0) return;
    const p: PendingCard = {
      token: newCallbackToken(),
      project: request.project,
      callId: request.callId,
      tool: request.tool,
      card: request.card,
      orphaned: false,
      step: 0,
      answers: [],
      labels: [],
      selected: new Set(),
      awaitingText: false,
      textMode: false,
    };
    pending.set(p.token, p);
    try {
      await ask(p);
    } catch {
      // The keyboard could not be sent: ask the same question as text, once.
      p.textMode = true;
      delete p.messageId;
      try {
        await ask(p);
      } catch {
        pending.delete(p.token);
        deps.gateway.answerTool(
          p.project,
          p.callId,
          'The question could not be delivered to the chat. Ask it again as plain text in your reply and end your turn.',
        );
      }
    }
  };

  const handleCallback = async (cb: IncomingCallback): Promise<void> => {
    const decoded = decodeAction(cb.data);
    const p = decoded ? pending.get(decoded.token) : undefined;
    if (!decoded || !p || p.messageId !== cb.messageId || decoded.step !== p.step) {
      await cb.answer(INACTIVE_TEXT).catch(() => undefined);
      return;
    }
    const step = stepOf(p);
    const { action } = decoded;
    if (action.kind === 'option') {
      const option = step.options[action.index];
      if (!option || step.multiSelect) {
        await cb.answer(INACTIVE_TEXT).catch(() => undefined);
        return;
      }
      // Claim the card before anything is awaited: a second tap must find it gone.
      const claimed = advance(p, option.answer, option.label);
      void cb.answer().catch(() => undefined);
      await claimed;
      return;
    }
    if (action.kind === 'toggle') {
      if (!step.options[action.index] || !step.multiSelect) {
        await cb.answer(INACTIVE_TEXT).catch(() => undefined);
        return;
      }
      if (p.selected.has(action.index)) p.selected.delete(action.index);
      else p.selected.add(action.index);
      await cb.answer().catch(() => undefined);
      const rendered = renderStep(p.token, p.card, p.step, p.selected);
      await deps.cards?.edit(cb.messageId, rendered.text, rendered.keyboard);
      return;
    }
    if (action.kind === 'submit') {
      if (!step.multiSelect) {
        await cb.answer(INACTIVE_TEXT).catch(() => undefined);
        return;
      }
      if (p.selected.size === 0) {
        await cb.answer(NEED_SELECTION_TEXT).catch(() => undefined);
        return;
      }
      const chosen = [...p.selected].sort((a, b) => a - b).map((i) => step.options[i]).filter((o) => o !== undefined);
      const claimed = advance(p, chosen.map((o) => o.answer).join(', '), chosen.map((o) => o.label).join(', '));
      void cb.answer().catch(() => undefined);
      await claimed;
      return;
    }
    // "Otra…": the next typed message is this step's answer.
    if (!step.other) {
      await cb.answer(INACTIVE_TEXT).catch(() => undefined);
      return;
    }
    p.awaitingText = true;
    await cb.answer(TYPE_ANSWER_TEXT).catch(() => undefined);
    const rendered = renderStep(p.token, p.card, p.step, p.selected);
    await deps.cards?.edit(cb.messageId, `${rendered.text}\n\n${TYPE_ANSWER_TEXT}`, rendered.keyboard);
  };

  const takeText = async (project: string, text: string): Promise<boolean> => {
    // A desktop run's identity need not be the chat's active project (a pane, a session key):
    // a line typed while a card waits for text is that card's answer wherever it came from.
    const waiting = [...pending.values()].reverse().filter((p) => p.awaitingText);
    const target = waiting.find((p) => p.project === project) ?? waiting[0];
    if (!target) return false;
    const step = stepOf(target);
    const typed = text.trim();
    if (target.textMode && step.options.length > 0) {
      const picks = typed
        .split(/[\s,;]+/)
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n));
      const valid = picks.length > 0 && picks.every((n) => n >= 1 && n <= step.options.length);
      if (valid && (step.multiSelect || picks.length === 1)) {
        const chosen = [...new Set(picks)].map((n) => step.options[n - 1]).filter((o) => o !== undefined);
        await advance(target, chosen.map((o) => o.answer).join(', '), chosen.map((o) => o.label).join(', '));
        return true;
      }
      if (!step.other) {
        await deps.say(project, `No entendí tu respuesta.\n${numbered(step)}`);
        return true;
      }
    }
    await advance(target, renderOtherAnswer(step, typed), typed);
    return true;
  };

  const expire = async (project: string): Promise<void> => {
    const gone = [...pending.values()].filter((p) => p.project === project);
    for (const p of gone) pending.delete(p.token);
    await Promise.all(gone.map((p) => settle(p, EXPIRED_SUFFIX)));
  };

  const settleAnswered = async (project: string, callId: string): Promise<void> => {
    const p = [...pending.values()].find((c) => c.project === project && c.callId === callId);
    if (!p) return;
    pending.delete(p.token);
    if (p.messageId === undefined) {
      await deps.say(p.project, ANSWERED_ON_DESKTOP_SUFFIX);
      return;
    }
    await settle(p, ANSWERED_ON_DESKTOP_SUFFIX);
  };

  const orphan = async (project: string): Promise<void> => {
    if (!deps.resume) return expire(project);
    const mine = [...pending.values()].filter((p) => p.project === project && !p.orphaned);
    for (const p of mine) p.orphaned = true;
    await Promise.all(
      mine.map(async (p) => {
        if (p.messageId !== undefined && deps.cards && !p.textMode) {
          const rendered = renderStep(p.token, p.card, p.step, p.selected);
          await deps.cards.edit(p.messageId, `${rendered.text}\n\n${ORPHAN_NOTE}`, rendered.keyboard).catch(() => undefined);
          return;
        }
        await deps.say(p.project, ORPHAN_NOTE).catch(() => undefined);
      }),
    );
  };

  const waiting = (project: string): boolean => [...pending.values()].some((p) => p.project === project && !p.orphaned);

  return { present, handleCallback, takeText, expire, orphan, settleAnswered, waiting };
}
