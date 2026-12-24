import { describe, it, expect, vi } from 'vitest';
import { buildAskUserCard, buildAssignCard, buildConfirmCard, buildPlanCard, buildReviewCard } from '../../../../shared/domain/remote-card';
import { buildAssignQuestion, parseAssignReply } from '../../../../shared/domain/cross-agent';
import type { InlineKeyboard } from '../infrastructure/telegram-client';
import {
  createCardResolver,
  type IncomingCallback,
} from './card-resolver';
import { testTranslator } from '../../../shared/i18n/testing';

const { t: tr } = testTranslator();

function setup(opts: { cards?: boolean; sendFails?: boolean; deliver?: boolean; resume?: boolean | 'absent' } = {}) {
  const resumed: Array<{ project: string; text: string; mode?: string }> = [];
  const orphanAnswered: Array<{ project: string; callId: string; answer: string }> = [];
  const sent: Array<{ text: string; keyboard: InlineKeyboard }> = [];
  const edits: Array<{ id: number; text: string; keyboard?: InlineKeyboard }> = [];
  const said: string[] = [];
  const answers: Array<{ project: string; callId: string; answer: string }> = [];
  let nextId = 100;
  const resolver = createCardResolver({ t: tr,
    gateway: {
      answerTool: (project, callId, answer) => {
        answers.push({ project, callId, answer });
        return opts.deliver ?? true;
      },
    },
    ...(opts.cards !== false && {
      cards: {
        send: async (text: string, keyboard: InlineKeyboard) => {
          if (opts.sendFails) throw new Error('boom');
          sent.push({ text, keyboard });
          return nextId++;
        },
        edit: async (id: number, text: string, keyboard?: InlineKeyboard) => {
          edits.push({ id, text, ...(keyboard !== undefined && { keyboard }) });
        },
      },
    }),
    say: async (_project, text) => {
      said.push(text);
    },
    onOrphanAnswered: (project, callId, answer) => void orphanAnswered.push({ project, callId, answer }),
    ...(opts.resume !== 'absent' && {
      resume: async (project: string, text: string, mode?: 'plan' | 'apply' | 'apply-yolo') => {
        resumed.push({ project, text, ...(mode !== undefined && { mode }) });
        return opts.resume === undefined ? true : opts.resume === true;
      },
    }),
  });
  const tap = (messageId: number, data: string): { cb: IncomingCallback; toasts: Array<string | undefined> } => {
    const toasts: Array<string | undefined> = [];
    return { cb: { id: 'cb', messageId, data, answer: async (t) => void toasts.push(t) }, toasts };
  };
  const dataOf = (row: number, sentIndex = 0): string => sent[sentIndex]?.keyboard[row]?.[0]?.callback_data ?? '';
  return { resolver, sent, edits, said, answers, resumed, orphanAnswered, tap, dataOf };
}

const two = buildAskUserCard({ questions: [{ question: '¿Cuál?', options: [{ label: 'A' }, { label: 'B' }] }] });
const REQ = { project: 'proj', callId: 'call-1', tool: 'ask_user' as const };

describe('card resolver — buttons', () => {
  it('sends the card with a keyboard and answers the run with the tapped option, then edits the message', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    expect(t.sent).toHaveLength(1);
    const { cb } = t.tap(100, t.dataOf(1));
    await t.resolver.handleCallback(cb);
    expect(t.answers).toEqual([{ project: 'proj', callId: 'call-1', answer: 'B' }]);
    expect(t.edits.at(-1)).toMatchObject({ id: 100 });
    expect(t.edits.at(-1)?.keyboard).toBeUndefined();
    expect(t.edits.at(-1)?.text).toContain('✔ B');
  });

  it('ignores a tap from a message that does not hold this card', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    const { cb, toasts } = t.tap(999, t.dataOf(0));
    await t.resolver.handleCallback(cb);
    expect(t.answers).toEqual([]);
    expect(toasts).toEqual([tr('telegram.ask.inactive')]);
  });

  it('answers once on a double tap', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    const data = t.dataOf(0);
    await Promise.all([t.resolver.handleCallback(t.tap(100, data).cb), t.resolver.handleCallback(t.tap(100, data).cb)]);
    expect(t.answers).toHaveLength(1);
  });

  it('says the question is no longer active for an unknown or expired token', async () => {
    const t = setup();
    const { cb, toasts } = t.tap(100, 'zzzzzz:0:o0');
    await t.resolver.handleCallback(cb);
    expect(toasts).toEqual([tr('telegram.ask.inactive')]);
    expect(t.answers).toEqual([]);
  });

  it('ignores garbage callback data', async () => {
    const t = setup();
    const { cb, toasts } = t.tap(100, 'not ours');
    await t.resolver.handleCallback(cb);
    expect(toasts).toEqual([tr('telegram.ask.inactive')]);
  });

  it('resolves two pending cards independently', async () => {
    const t = setup();
    await t.resolver.present({ project: 'proj', callId: 'call-1', tool: 'ask_user', card: two });
    await t.resolver.present({ project: 'proj', callId: 'call-2', tool: 'ask_user', card: two });
    await t.resolver.handleCallback(t.tap(101, t.dataOf(0, 1)).cb);
    await t.resolver.handleCallback(t.tap(100, t.dataOf(1, 0)).cb);
    expect(t.answers).toEqual([
      { project: 'proj', callId: 'call-2', answer: 'A' },
      { project: 'proj', callId: 'call-1', answer: 'B' },
    ]);
  });

  it('multiSelect toggles marks and Submit joins the selected answers', async () => {
    const t = setup();
    const card = buildAskUserCard({ questions: [{ question: '¿Cuáles?', multiSelect: true, options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }] }] });
    await t.resolver.present({ ...REQ, card });
    await t.resolver.handleCallback(t.tap(100, t.dataOf(0)).cb);
    await t.resolver.handleCallback(t.tap(100, t.dataOf(2)).cb);
    expect(t.edits.at(-1)?.keyboard?.[0]?.[0]?.text).toBe('✅ A');
    const submit = t.sent[0]?.keyboard.find((r) => r[0]?.text.includes('Enviar'))?.[0]?.callback_data ?? '';
    await t.resolver.handleCallback(t.tap(100, submit).cb);
    expect(t.answers).toEqual([{ project: 'proj', callId: 'call-1', answer: 'A, C' }]);
  });

  it('Submit with nothing selected asks for a selection and answers nothing', async () => {
    const t = setup();
    const card = buildAskUserCard({ questions: [{ question: '¿Cuáles?', multiSelect: true, options: [{ label: 'A' }] }] });
    await t.resolver.present({ ...REQ, card });
    const submit = t.sent[0]?.keyboard.find((r) => r[0]?.text.includes('Enviar'))?.[0]?.callback_data ?? '';
    const { cb, toasts } = t.tap(100, submit);
    await t.resolver.handleCallback(cb);
    expect(t.answers).toEqual([]);
    expect(toasts[0]).toMatch(/al menos una/);
  });

  it('"Otra…" makes the next typed message the answer', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    const other = t.sent[0]?.keyboard.at(-1)?.[0]?.callback_data ?? '';
    await t.resolver.handleCallback(t.tap(100, other).cb);
    expect(await t.resolver.takeText('proj', 'una tercera vía')).toBe(true);
    expect(t.answers).toEqual([{ project: 'proj', callId: 'call-1', answer: 'una tercera vía' }]);
  });

  it('does not consume typed text when nothing is waiting for it', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    expect(await t.resolver.takeText('proj', 'hola')).toBe(false);
  });

  it('asks several questions one after another on the same message and answers once at the end', async () => {
    const t = setup();
    const card = buildAskUserCard({
      questions: [
        { question: 'uno', options: [{ label: 'x' }] },
        { header: 'Dos', question: 'dos', options: [{ label: 'y' }] },
      ],
    });
    await t.resolver.present({ ...REQ, card });
    await t.resolver.handleCallback(t.tap(100, t.dataOf(0)).cb);
    expect(t.answers).toEqual([]);
    const next = t.edits.at(-1)?.keyboard?.[0]?.[0]?.callback_data ?? '';
    await t.resolver.handleCallback(t.tap(100, next).cb);
    expect(t.answers).toEqual([{ project: 'proj', callId: 'call-1', answer: 'uno: x\nDos: y' }]);
  });

  it('a stale button of a previous step is rejected', async () => {
    const t = setup();
    const card = buildAskUserCard({ questions: [{ question: 'uno', options: [{ label: 'x' }] }, { question: 'dos', options: [{ label: 'y' }] }] });
    await t.resolver.present({ ...REQ, card });
    const first = t.dataOf(0);
    await t.resolver.handleCallback(t.tap(100, first).cb);
    const { cb, toasts } = t.tap(100, first);
    await t.resolver.handleCallback(cb);
    expect(toasts).toEqual([tr('telegram.ask.inactive')]);
    expect(t.answers).toEqual([]);
  });

  it('a confirmation answers with the exact desktop strings and "always" only from its own button', async () => {
    const t = setup();
    const card = buildConfirmCard({ action: 'git push' }, true, tr);
    await t.resolver.present({ project: 'proj', callId: 'c1', tool: 'confirm', card });
    const rows = t.sent[0]?.keyboard ?? [];
    expect(rows.map((r) => r[0]?.text)).toEqual(['✅ Sí', '✅ Sí, siempre', '❌ No']);
    await t.resolver.handleCallback(t.tap(100, rows[0]?.[0]?.callback_data ?? '').cb);
    expect(t.answers[0]?.answer).toContain('CONFIRMED');
    expect(t.answers[0]?.answer).not.toContain('always allow');
  });

  it('a question without options is asked as text and the next line answers it', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: buildAskUserCard('¿Cómo lo llamamos?') });
    expect(t.sent[0]?.text).toContain('Escribe tu respuesta');
    expect(await t.resolver.takeText('proj', 'Devia')).toBe(true);
    expect(t.answers[0]?.answer).toBe('Devia');
  });

  it('tells the user when the agent is no longer waiting', async () => {
    const t = setup({ deliver: false });
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.handleCallback(t.tap(100, t.dataOf(0)).cb);
    expect(t.said.at(-1)).toMatch(/ya no está esperando/);
    expect(t.edits.at(-1)?.text).toContain(tr('telegram.ask.expired'));
  });
});

describe('card resolver — assign_agents', () => {
  it('asks one step per role and answers with the "n. key" lines parseAssignReply reads', async () => {
    const t = setup();
    const question = buildAssignQuestion(['implementer', 'reviewer'], ['claude', 'pi'], 'claude');
    await t.resolver.present({ project: 'proj', callId: 'a1', tool: 'assign_agents', card: buildAssignCard(question, 'claude', tr) });
    expect(t.sent[0]?.text).toContain('(1/2)');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(1)).cb);
    expect(t.answers).toEqual([]);
    const second = t.edits.at(-1)?.keyboard?.[0]?.[0]?.callback_data ?? '';
    await t.resolver.handleCallback(t.tap(100, second).cb);
    const answer = t.answers[0]?.answer ?? '';
    expect(answer).toBe('1. b\n2. a');
    expect(parseAssignReply(answer, question).ok).toBe(true);
  });
});

describe('card resolver — expiry', () => {
  it('edits pending cards to "Caducada" and rejects later taps', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.expire('proj');
    expect(t.edits.at(-1)?.text).toContain(tr('telegram.ask.expired'));
    expect(t.edits.at(-1)?.keyboard).toBeUndefined();
    const { cb, toasts } = t.tap(100, t.dataOf(0));
    await t.resolver.handleCallback(cb);
    expect(toasts).toEqual([tr('telegram.ask.inactive')]);
    expect(t.answers).toEqual([]);
  });

  it('leaves the cards of other projects alone', async () => {
    const t = setup();
    await t.resolver.present({ project: 'other', callId: 'x', tool: 'ask_user', card: two });
    await t.resolver.expire('proj');
    expect(t.edits).toEqual([]);
  });
});

describe('card resolver — answered on the desktop (S-77)', () => {
  it('edits the card to "Respondida en Devia", removes the buttons and rejects a later tap', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.settleAnswered('proj', 'call-1');
    expect(t.edits.at(-1)?.text).toContain(tr('telegram.ask.answered_desktop'));
    expect(t.edits.at(-1)?.keyboard).toBeUndefined();
    const { cb, toasts } = t.tap(100, t.dataOf(0));
    await t.resolver.handleCallback(cb);
    expect(toasts).toEqual([tr('telegram.ask.inactive')]);
    expect(t.answers).toEqual([]);
  });

  it('tells a text-mode chat the same thing, and a typed answer afterwards is not consumed', async () => {
    const t = setup({ cards: false });
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.settleAnswered('proj', 'call-1');
    expect(t.said.at(-1)).toBe(tr('telegram.ask.answered_desktop'));
    expect(await t.resolver.takeText('proj', '1')).toBe(false);
  });

  it('ignores a call it does not know, or one that belongs to another project', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.settleAnswered('proj', 'ghost');
    await t.resolver.settleAnswered('other', 'call-1');
    expect(t.edits).toEqual([]);
  });

  it('a typed answer reaches a waiting card even when the chat is on another project', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: buildAskUserCard('¿Cómo lo llamamos?') });
    expect(await t.resolver.takeText('another-active-project', 'Devia')).toBe(true);
    expect(t.answers).toEqual([{ project: 'proj', callId: 'call-1', answer: 'Devia' }]);
  });
});

describe('card resolver — text fallback', () => {
  it('asks as a numbered list when there is no transport, and a number answers', async () => {
    const t = setup({ cards: false });
    await t.resolver.present({ ...REQ, card: two });
    expect(t.said[0]).toContain('1. A');
    expect(t.said[0]).toContain('2. B');
    expect(await t.resolver.takeText('proj', '2')).toBe(true);
    expect(t.answers).toEqual([{ project: 'proj', callId: 'call-1', answer: 'B' }]);
  });

  it('falls back to text when sending the keyboard fails, and the run is not left hanging', async () => {
    const t = setup({ sendFails: true });
    await t.resolver.present({ ...REQ, card: two });
    expect(t.said[0]).toContain('1. A');
    expect(await t.resolver.takeText('proj', '1')).toBe(true);
    expect(t.answers[0]?.answer).toBe('A');
  });

  it('accepts free text as the answer when the question allows it', async () => {
    const t = setup({ cards: false });
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.takeText('proj', 'otra cosa');
    expect(t.answers[0]?.answer).toBe('otra cosa');
  });

  it('re-asks when a confirmation gets something that is not a number', async () => {
    const t = setup({ cards: false });
    await t.resolver.present({ project: 'proj', callId: 'c1', tool: 'confirm', card: buildConfirmCard({ action: 'x' }, false, tr) });
    expect(await t.resolver.takeText('proj', 'quizá')).toBe(true);
    expect(t.answers).toEqual([]);
    expect(t.said.at(-1)).toContain('No entendí');
    await t.resolver.takeText('proj', '2');
    expect(t.answers[0]?.answer).toContain('REFUSED');
  });

  it('unknown numbers do not answer a multi-choice question', async () => {
    const t = setup({ cards: false });
    const card = buildAskUserCard({ questions: [{ question: 'q', options: [{ label: 'A' }] }] });
    await t.resolver.present({ ...REQ, card });
    await t.resolver.takeText('proj', '7');
    expect(t.answers[0]?.answer).toBe('7');
  });
});

describe('card resolver — misc', () => {
  it('present ignores a card with no steps', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: { tool: 'ask_user', steps: [] } });
    expect(t.sent).toEqual([]);
    expect(vi.isMockFunction(t.resolver.present)).toBe(false);
  });
});

describe('card resolver — orphaned cards (S-81)', () => {
  const confirm = buildConfirmCard({ action: 'rm -rf dist' }, false, tr);

  it('orphan() keeps the buttons and adds a note that the agent stopped', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.orphan('proj');
    const edit = t.edits.at(-1);
    expect(edit?.id).toBe(100);
    expect(edit?.keyboard?.length).toBeGreaterThan(0);
    expect(edit?.text).toContain(tr('telegram.ask.orphan_note'));
  });

  it('a tap on an orphan resumes the session with the framed answer and never touches the dead run', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.orphan('proj');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(1)).cb);
    expect(t.answers).toEqual([]);
    expect(t.resumed).toEqual([{ project: 'proj', text: 'Mi respuesta a tu pregunta «¿Cuál?»: B' }]);
    expect(t.edits.at(-1)?.text).toContain('✔ B');
    expect(t.edits.at(-1)?.keyboard).toBeUndefined();
  });

  it('tells the desktop the orphan was answered here, only once the session was resumed', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.orphan('proj');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(1)).cb);
    expect(t.orphanAnswered).toEqual([{ project: 'proj', callId: 'call-1', answer: 'B' }]);
    const busy = setup({ resume: false });
    await busy.resolver.present({ ...REQ, card: two });
    await busy.resolver.orphan('proj');
    await busy.resolver.handleCallback(busy.tap(100, busy.dataOf(0)).cb);
    expect(busy.orphanAnswered).toEqual([]);
  });

  it('a double tap on an orphan resumes once', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.orphan('proj');
    const data = t.dataOf(0);
    await Promise.all([t.resolver.handleCallback(t.tap(100, data).cb), t.resolver.handleCallback(t.tap(100, data).cb)]);
    expect(t.resumed).toHaveLength(1);
  });

  it('a confirm orphan tells the agent the action is asked again', async () => {
    const t = setup();
    await t.resolver.present({ project: 'proj', callId: 'c2', tool: 'confirm', card: confirm });
    await t.resolver.orphan('proj');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(0)).cb);
    expect(t.resumed[0]?.text).toContain('volverá a pedir esta acción');
  });

  it('when the session cannot be resumed (busy) the card stays answerable and says so', async () => {
    const t = setup({ resume: false });
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.orphan('proj');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(0)).cb);
    expect(t.said.at(-1)).toBe(tr('telegram.ask.resume_busy'));
    await t.resolver.handleCallback(t.tap(100, t.dataOf(1)).cb);
    expect(t.resumed).toHaveLength(2);
  });

  it('without a resume port an orphan is expired like before', async () => {
    const t = setup({ resume: 'absent' });
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.orphan('proj');
    expect(t.edits.at(-1)?.text).toContain(tr('telegram.ask.expired'));
  });

  it('expire() still closes an orphan (/stop, /reset)', async () => {
    const t = setup();
    await t.resolver.present({ ...REQ, card: two });
    await t.resolver.orphan('proj');
    await t.resolver.expire('proj');
    const { cb, toasts } = t.tap(100, t.dataOf(0));
    await t.resolver.handleCallback(cb);
    expect(toasts).toEqual([tr('telegram.ask.inactive')]);
    expect(t.resumed).toEqual([]);
  });
});

describe('plan cards (S-83)', () => {
  const planCard = buildPlanCard({ title: 'Mi plan', plan: 'Hacer X', steps: [{ id: 'step-1', text: 'Uno' }] }, tr);
  const PLAN_REQ = { project: 'proj', callId: 'plan-1', tool: 'plan_approve' as const, card: planCard };

  it('draws the plan with its three buttons and answers the run with the exact decision', async () => {
    const t = setup();
    await t.resolver.present(PLAN_REQ);
    expect(t.sent[0]?.text).toContain('Hacer X');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(0)).cb);
    expect(t.answers[0]?.answer).toContain('APPROVED the plan and switched Devia to apply mode');
  });

  it('turns a typed line into a keep-planning comment', async () => {
    // The "Otra…" tap opens the text answer.
    const open = setup();
    await open.resolver.present(PLAN_REQ);
    const otherRow = open.sent[0]?.keyboard.findIndex((row) => row.some((b) => b.text.includes('Otra')));
    expect(otherRow).toBeGreaterThanOrEqual(0);
    await open.resolver.handleCallback(open.tap(100, open.dataOf(otherRow ?? 0)).cb);
    await open.resolver.takeText('proj', 'añade tests');
    expect(open.answers[0]?.answer).toContain('KEEP PLANNING');
    expect(open.answers[0]?.answer).toContain('añade tests');
  });

  it('an orphaned plan approved from Telegram starts the execution in apply mode with the plan inlined', async () => {
    const t = setup();
    await t.resolver.present(PLAN_REQ);
    await t.resolver.orphan('proj');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(1)).cb);
    expect(t.answers).toEqual([]);
    expect(t.resumed).toHaveLength(1);
    expect(t.resumed[0]?.mode).toBe('apply-yolo');
    expect(t.resumed[0]?.text).toContain('Hacer X');
    expect(t.resumed[0]?.text).toContain('step-1: Uno');
  });

  it('an orphaned plan sent back to planning resumes in plan mode', async () => {
    const t = setup();
    await t.resolver.present(PLAN_REQ);
    await t.resolver.orphan('proj');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(2)).cb);
    expect(t.resumed[0]?.mode).toBe('plan');
  });
});
describe('card resolver — orphaned review (S-102)', () => {
  it('a comment typed after the run ended resumes the session with it', async () => {
    const t = setup();
    await t.resolver.present({ project: 'proj', callId: 'r1', tool: 'request_review', card: buildReviewCard({ intro: 'Mira' }, tr) });
    await t.resolver.orphan('proj');
    await t.resolver.handleCallback(t.tap(100, t.dataOf(1)).cb);
    await t.resolver.takeText('proj', 'revisa x');
    expect(t.answers).toEqual([]);
    expect(t.resumed).toHaveLength(1);
    expect(t.resumed[0]?.text).toContain('revisa x');
  });
});
