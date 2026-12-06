import { describe, expect, it } from 'vitest';
import { frameOrphanAnswer, isOrphanCard, openOrphanCards, orphanQuestionText, type OrphanCard } from './orphan-card';

const labels = { prefix: 'Answer to your question', confirmNote: 'The action is requested again.' };

function card(over: Partial<OrphanCard> = {}): OrphanCard {
  return {
    kind: 'pending_card',
    id: 'orphan-c1',
    callId: 'c1',
    tool: 'ask_user',
    input: { question: 'Which branch?' },
    question: 'Which branch?',
    status: 'open',
    createdAt: 1,
    ...over,
  };
}

describe('orphan-card', () => {
  it('isOrphanCard accepts a valid card', () => {
    expect(isOrphanCard(card())).toBe(true);
  });

  it('isOrphanCard rejects objects without callId', () => {
    const { callId: _omit, ...rest } = card();
    expect(isOrphanCard(rest)).toBe(false);
    expect(isOrphanCard(null)).toBe(false);
    expect(isOrphanCard({ kind: 'pending_card', callId: 'x', status: 'weird' })).toBe(false);
  });

  it('openOrphanCards ignores answered and dismissed cards and other messages', () => {
    const msgs = [
      { role: 'user', text: 'hi' },
      card({ callId: 'a' }),
      card({ callId: 'b', status: 'answered' }),
      card({ callId: 'c', status: 'dismissed' }),
    ];
    expect(openOrphanCards(msgs).map((c) => c.callId)).toEqual(['a']);
  });

  it('frameOrphanAnswer includes the question and the answer', () => {
    expect(frameOrphanAnswer(card(), 'main', labels)).toBe('Answer to your question «Which branch?»: main');
  });

  it('frameOrphanAnswer adds the confirm note for confirm cards only', () => {
    const confirm = frameOrphanAnswer(card({ tool: 'confirm', question: 'rm -rf x' }), 'yes', labels);
    expect(confirm).toContain('The action is requested again.');
    expect(frameOrphanAnswer(card(), 'yes', labels)).not.toContain('requested again');
  });

  it('orphanQuestionText picks the first readable field of the tool input, else the tool name', () => {
    expect(orphanQuestionText('confirm', { action: 'rm -rf dist' })).toBe('rm -rf dist');
    expect(orphanQuestionText('plan_approve', { title: 'My plan', plan: 'body' })).toBe('My plan');
    expect(orphanQuestionText('pick', { prompt: 'Choose a file' })).toBe('Choose a file');
    expect(orphanQuestionText('request_review', {})).toBe('request_review');
    expect(orphanQuestionText('pick', null)).toBe('pick');
  });
});
