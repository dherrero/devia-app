import { describe, expect, it } from 'vitest';
import { canOrphan, frameOrphanAnswer, isOrphanCard, openOrphanCards, orphanQuestionText, orphanToQuestionEvent, shouldOrphanOnEnd, type OrphanCard } from './orphan-card';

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

  it('shouldOrphanOnEnd keeps cards for every end except a user stop or a guard', () => {
    expect(shouldOrphanOnEnd(undefined)).toBe(true);
    expect(shouldOrphanOnEnd('question_timeout')).toBe(true);
    expect(shouldOrphanOnEnd('idle')).toBe(true);
    expect(shouldOrphanOnEnd('user')).toBe(false);
    expect(shouldOrphanOnEnd('guard')).toBe(false);
  });

  it('canOrphan is false only for a wait, which has nothing to answer later', () => {
    expect(canOrphan('wait')).toBe(false);
    expect(canOrphan('ask_user')).toBe(true);
    expect(canOrphan('confirm')).toBe(true);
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

  it('orphanQuestionText reads the intro of a review', () => {
    expect(orphanQuestionText('request_review', { intro: 'Mira el store', paths: ['a.ts'] })).toBe('Mira el store');
  });

  describe('orphanToQuestionEvent', () => {
    const q = { yes: 'Yes, do it', no: 'No, cancel', planHint: 'Switch to apply mode first.', reviewTitle: 'Review of changes', reviewOk: 'Looks good' };

    it('a request_review card shows intro and files and offers to accept them', () => {
      const event = orphanToQuestionEvent(
        card({ tool: 'request_review', input: { intro: 'Mira el store', paths: ['a.ts', 'b.ts'] }, question: 'request_review' }),
        '/ws/p',
        q,
      );
      expect(event.question).toBe('Review of changes');
      const prompt = event.questions?.[0];
      expect(prompt?.context).toContain('Mira el store');
      expect(prompt?.context).toContain('a.ts');
      expect(prompt?.context).toContain('b.ts');
      expect(prompt?.options).toEqual([{ label: 'Looks good' }]);
    });

    it('a request_review card without intro or paths has no context', () => {
      const event = orphanToQuestionEvent(card({ tool: 'request_review', input: {}, question: 'request_review' }), '/ws/p', q);
      expect(event.question).toBe('Review of changes');
      expect(event.questions?.[0]?.context).toBeUndefined();
    });

    it('an ask_user card keeps its questions and options', () => {
      const event = orphanToQuestionEvent(
        card({ input: { questions: [{ question: 'Which branch?', options: [{ label: 'main' }, { label: 'dev' }] }] } }),
        '/ws/p',
        q,
      );
      expect(event).toMatchObject({ project: '/ws/p', toolUseId: 'c1', question: 'Which branch?' });
      expect(event.questions?.[0]?.options?.map((o) => o.label)).toEqual(['main', 'dev']);
    });

    it('a confirm card shows the whole action as context and offers yes / no', () => {
      const event = orphanToQuestionEvent(
        card({ tool: 'confirm', input: { action: 'rm -rf dist', detail: 'removes the build' }, question: 'rm -rf dist' }),
        '/ws/p',
        q,
      );
      const prompt = event.questions?.[0];
      expect(prompt?.context).toContain('rm -rf dist');
      expect(prompt?.context).toContain('removes the build');
      expect(prompt?.options?.map((o) => o.label)).toEqual(['Yes, do it', 'No, cancel']);
    });

    it('a plan_approve card shows the plan as context with the mode hint and no fixed options', () => {
      const event = orphanToQuestionEvent(
        card({ tool: 'plan_approve', input: { title: 'My plan', plan: '## Steps\n1. one' }, question: 'My plan' }),
        '/ws/p',
        q,
      );
      const prompt = event.questions?.[0];
      expect(prompt?.context).toContain('## Steps');
      expect(prompt?.context).toContain('Switch to apply mode first.');
      expect(prompt?.options).toBeUndefined();
    });

    it('a pick card is a plain question the user answers by typing', () => {
      const event = orphanToQuestionEvent(card({ tool: 'pick', input: { prompt: 'Choose a file' }, question: 'Choose a file' }), '/ws/p', q);
      expect(event.question).toBe('Choose a file');
      expect(event.questions?.[0]?.options).toBeUndefined();
    });
  });
});
