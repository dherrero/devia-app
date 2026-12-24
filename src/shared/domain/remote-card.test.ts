import { describe, it, expect } from 'vitest';
import { buildAskUserCard, buildAssignCard, buildConfirmCard, buildPlanCard, buildReviewCard, composeRemoteAnswer, isRemoteCardTool, renderOtherAnswer, PLAN_CARD_TEXT_LIMIT } from './remote-card';
import { buildAssignQuestion } from './cross-agent';
import { classifyUiDecision, renderRequestReviewResult } from './ui-tools';
import { testTranslator } from '../../main/shared/i18n/testing';

const { t } = testTranslator();

describe('buildAskUserCard', () => {
  it('maps the agent options to buttons whose answer is the label', () => {
    const card = buildAskUserCard({ questions: [{ question: '¿Cuál?', options: [{ label: 'A' }, { label: 'B', description: 'beta' }] }] });
    expect(card.steps[0]?.options.map((o) => o.answer)).toEqual(['A', 'B']);
    expect(card.steps[0]?.other).toBe(true);
  });

  it('keeps one step per question and marks multiSelect', () => {
    const card = buildAskUserCard({
      questions: [
        { question: 'uno', options: [{ label: 'x' }] },
        { question: 'dos', multiSelect: true, options: [{ label: 'y' }, { label: 'z' }] },
      ],
    });
    expect(card.steps).toHaveLength(2);
    expect(card.steps[1]?.multiSelect).toBe(true);
  });

  it('accepts a plain string question with no options', () => {
    const card = buildAskUserCard('¿Hola?');
    expect(card.steps[0]).toMatchObject({ question: '¿Hola?', options: [], multiSelect: false, other: true });
  });
});

describe('buildConfirmCard', () => {
  it('answers with the same strings the desktop card produces', () => {
    const card = buildConfirmCard({ action: 'rm -rf dist' }, true, t);
    const [yes, always, no] = card.steps[0]?.options ?? [];
    expect(classifyUiDecision('confirm', yes?.answer ?? '')).toBe('yes');
    expect(classifyUiDecision('confirm', always?.answer ?? '')).toBe('always');
    expect(classifyUiDecision('confirm', no?.answer ?? '')).toBe('no');
  });

  it('offers "always" only when allowed', () => {
    expect(buildConfirmCard({ action: 'x' }, false, t).steps[0]?.options).toHaveLength(2);
  });

  it('flags danger in the text', () => {
    expect(buildConfirmCard({ action: 'x', danger: true }, false, t).steps[0]?.question.startsWith('⚠️')).toBe(true);
  });
});

describe('buildAssignCard', () => {
  it('builds one step per role and answers in the "n. key" form parseAssignReply reads', () => {
    const q = buildAssignQuestion(['implementer', 'reviewer'], ['claude', 'codex'], 'claude');
    const card = buildAssignCard(q, 'claude', t);
    expect(card.steps).toHaveLength(2);
    expect(composeRemoteAnswer(card, ['1. b', '2. a'])).toBe('1. b\n2. a');
  });
});

describe('composeRemoteAnswer', () => {
  it('returns the single answer as is', () => {
    expect(composeRemoteAnswer(buildAskUserCard('q'), ['sí'])).toBe('sí');
  });

  it('labels each answer when several questions were asked', () => {
    const card = buildAskUserCard({ questions: [{ question: 'uno' }, { header: 'Dos', question: 'dos' }] });
    expect(composeRemoteAnswer(card, ['a', 'b'])).toBe('uno: a\nDos: b');
  });
});

describe('buildPlanCard (S-83)', () => {
  const plan = { title: 'Mi plan', plan: 'Hacer **X**', steps: [{ id: 'step-1', text: 'Uno' }, { id: 'step-2', text: 'Dos' }], risks: 'Ninguno' };

  it('is a remote card tool', () => {
    expect(isRemoteCardTool('plan_approve')).toBe(true);
  });

  it('shows title, plan, steps and risks in one step', () => {
    const card = buildPlanCard(plan, t);
    expect(card.tool).toBe('plan_approve');
    expect(card.steps).toHaveLength(1);
    const q = card.steps[0]!.question;
    expect(q).toContain('Mi plan');
    expect(q).toContain('Hacer **X**');
    expect(q).toContain('1. Uno');
    expect(q).toContain('2. Dos');
    expect(q).toContain('Ninguno');
  });

  it('offers approve, approve yolo and keep planning with the exact agent results', () => {
    const [step] = buildPlanCard(plan, t).steps;
    expect(step!.options).toHaveLength(3);
    expect(step!.options.map((o) => classifyUiDecision('plan_approve', o.answer))).toEqual([
      'approved_and_run',
      'approved_and_run_yolo',
      'keep_planning',
    ]);
    expect(step!.multiSelect).toBe(false);
  });

  it('turns typed text into a keep-planning comment', () => {
    const [step] = buildPlanCard(plan, t).steps;
    expect(step!.other).toBe(true);
    const answer = renderOtherAnswer(step!, 'añade tests');
    expect(classifyUiDecision('plan_approve', answer)).toBe('keep_planning');
    expect(answer).toContain('añade tests');
  });

  it('leaves typed text untouched on other cards', () => {
    const [step] = buildAskUserCard('¿Hola?').steps;
    expect(renderOtherAnswer(step!, 'hola')).toBe('hola');
  });

  it('cuts a very long plan to fit one chat message', () => {
    const q = buildPlanCard({ title: 't', plan: 'x'.repeat(10000) }, t).steps[0]!.question;
    expect(q.length).toBeLessThanOrEqual(PLAN_CARD_TEXT_LIMIT + 200);
    expect(q).toContain('…');
  });
});

describe('buildReviewCard (S-102)', () => {
  it('shows intro and files with one tap to accept and a free-text comment', () => {
    const card = buildReviewCard({ intro: 'Mira el store', paths: ['a.ts'] }, t);
    expect(card.tool).toBe('request_review');
    expect(card.steps).toHaveLength(1);
    const step = card.steps[0]!;
    expect(step.question).toContain('🔍 Revisión de cambios');
    expect(step.question).toContain('Mira el store');
    expect(step.question).toContain('a.ts');
    expect(step.options).toEqual([{ label: '✅ Dar por buena', answer: renderRequestReviewResult({ decision: 'approve' }) }]);
    expect(step.other).toBe(true);
    expect(isRemoteCardTool('request_review')).toBe(true);
  });

  it('reads a typed answer as the review comments', () => {
    const step = buildReviewCard({}, t).steps[0]!;
    expect(renderOtherAnswer(step, 'revisa x')).toBe(renderRequestReviewResult({ decision: 'send', prompt: 'revisa x' }));
  });

  it('cuts a text too long for one chat message', () => {
    const { question } = buildReviewCard({ intro: 'x'.repeat(5000) }, t).steps[0]!;
    expect(question.length).toBeLessThan(PLAN_CARD_TEXT_LIMIT + 100);
    expect(question).toContain('recortada');
  });
});
