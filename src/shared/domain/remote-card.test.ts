import { describe, it, expect } from 'vitest';
import { buildAskUserCard, buildAssignCard, buildConfirmCard, composeRemoteAnswer } from './remote-card';
import { buildAssignQuestion } from './cross-agent';
import { classifyUiDecision } from './ui-tools';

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
    const card = buildConfirmCard({ action: 'rm -rf dist' }, true);
    const [yes, always, no] = card.steps[0]?.options ?? [];
    expect(classifyUiDecision('confirm', yes?.answer ?? '')).toBe('yes');
    expect(classifyUiDecision('confirm', always?.answer ?? '')).toBe('always');
    expect(classifyUiDecision('confirm', no?.answer ?? '')).toBe('no');
  });

  it('offers "always" only when allowed', () => {
    expect(buildConfirmCard({ action: 'x' }, false).steps[0]?.options).toHaveLength(2);
  });

  it('flags danger in the text', () => {
    expect(buildConfirmCard({ action: 'x', danger: true }, false).steps[0]?.question.startsWith('⚠️')).toBe(true);
  });
});

describe('buildAssignCard', () => {
  it('builds one step per role and answers in the "n. key" form parseAssignReply reads', () => {
    const q = buildAssignQuestion(['implementer', 'reviewer'], ['claude', 'codex'], 'claude');
    const card = buildAssignCard(q, 'claude');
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
