/**
 * Pure translation of one step of a `RemoteCard` into the Telegram message that
 * asks it: the text and its inline keyboard (T-773, S-76).
 *
 * `callback_data` is capped at 64 bytes by the Bot API, so a button never
 * carries a label or a call id: only `<token>:<step>:<action>`, where `token`
 * is a short random id the router maps back to the pending call. The full
 * question always travels in the message text; a long label is cut on its
 * button and written out in full under the question.
 */
import type { Translate } from '../../../../shared/domain/language';
import type { RemoteCard } from '../../../../shared/domain/remote-card';
import type { InlineKeyboard } from '../infrastructure/telegram-client';

const MAX_BUTTON_CHARS = 40;
const MAX_CALLBACK_BYTES = 64;

export type CardAction =
  | { kind: 'option'; index: number }
  | { kind: 'toggle'; index: number }
  | { kind: 'submit' }
  | { kind: 'other' };

export interface RenderedStep {
  text: string;
  keyboard: InlineKeyboard;
}

/** Short, URL-safe, unguessable enough to tell two pending cards apart. */
export function newCallbackToken(): string {
  return Math.random().toString(36).slice(2, 8).padEnd(6, '0');
}

export function encodeAction(token: string, step: number, action: CardAction): string {
  const code =
    action.kind === 'option' ? `o${action.index}`
    : action.kind === 'toggle' ? `t${action.index}`
    : action.kind === 'submit' ? 's'
    : 'x';
  const data = `${token}:${step}:${code}`;
  if (Buffer.byteLength(data, 'utf8') > MAX_CALLBACK_BYTES) throw new Error('callback_data too long');
  return data;
}

export function decodeAction(data: string): { token: string; step: number; action: CardAction } | null {
  const m = /^([0-9a-z]{1,16}):(\d{1,3}):(?:o(\d{1,3})|t(\d{1,3})|(s)|(x))$/.exec(data);
  if (!m) return null;
  const token = m[1] as string;
  const step = Number(m[2]);
  if (m[3] !== undefined) return { token, step, action: { kind: 'option', index: Number(m[3]) } };
  if (m[4] !== undefined) return { token, step, action: { kind: 'toggle', index: Number(m[4]) } };
  if (m[5] !== undefined) return { token, step, action: { kind: 'submit' } };
  return { token, step, action: { kind: 'other' } };
}

function clip(label: string): string {
  const chars = Array.from(label);
  return chars.length <= MAX_BUTTON_CHARS ? label : `${chars.slice(0, MAX_BUTTON_CHARS - 1).join('')}…`;
}

/** Render step `stepIndex`; `selected` are the option indexes ticked on a multi-select. */
export function renderStep(
  token: string,
  card: RemoteCard,
  stepIndex: number,
  t: Translate,
  selected: ReadonlySet<number> = new Set(),
): RenderedStep {
  const step = card.steps[stepIndex];
  if (!step) throw new Error(`step ${stepIndex} does not exist`);
  const progress = card.steps.length > 1 ? `(${stepIndex + 1}/${card.steps.length}) ` : '';
  const lines = [`${progress}${step.header ? `${step.header}\n` : ''}${step.question}`];
  const detailed = step.options.some((o) => o.description !== undefined || Array.from(o.label).length > MAX_BUTTON_CHARS);
  if (detailed) {
    lines.push(
      '',
      ...step.options.map((o, i) => `${i + 1}. ${o.label}${o.description ? ` — ${o.description}` : ''}`),
    );
  }
  if (step.multiSelect) lines.push('', t('telegram.card.multi_hint'));

  const keyboard: InlineKeyboard = step.options.map((o, i) => [
    {
      text: step.multiSelect ? `${selected.has(i) ? '✅' : '⬜'} ${clip(o.label)}` : clip(o.label),
      callback_data: encodeAction(token, stepIndex, { kind: step.multiSelect ? 'toggle' : 'option', index: i }),
    },
  ]);
  if (step.multiSelect) {
    keyboard.push([{ text: t('telegram.card.submit'), callback_data: encodeAction(token, stepIndex, { kind: 'submit' }) }]);
  }
  if (step.other) {
    keyboard.push([{ text: t('telegram.card.other'), callback_data: encodeAction(token, stepIndex, { kind: 'other' }) }]);
  }
  return { text: lines.join('\n'), keyboard };
}
