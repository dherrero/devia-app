import { describe, expect, it, vi } from 'vitest';

import type { ProjectDualReview } from '../../../../shared/domain/dual-review';
import { SetDualReviewUseCase } from './set-dual-review.use-case';

function build(known: Record<string, string> = { pi: 'cli', codex: 'cli', gemini: 'cli', apiagent: 'api' }) {
  const record: { dualReview?: ProjectDualReview } = {};
  const save = vi.fn();
  const uc = new SetDualReviewUseCase({
    agents: { get: (id: string) => (id in known ? { providerType: known[id] } : null) },
    projects: { getOrCreate: () => record as never },
    state: { save } as never,
  });
  return { uc, record, save };
}

describe('SetDualReviewUseCase', () => {
  it('stores a valid setting and persists state', () => {
    const { uc, record, save } = build();
    expect(uc.execute('proj', { mode: 'always', reviewers: ['codex', 'gemini'] })).toEqual({
      accepted: true,
      value: { mode: 'always', reviewers: ['codex', 'gemini'] },
    });
    expect(record.dualReview).toEqual({ mode: 'always', reviewers: ['codex', 'gemini'] });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('null restores the default', () => {
    const { uc, record } = build();
    uc.execute('proj', { mode: 'off' });
    expect(uc.execute('proj', null)).toEqual({ accepted: true, value: { mode: 'sensitive' } });
    expect(record.dualReview).toEqual({ mode: 'sensitive' });
  });

  it('rejects an unknown agent, a non-CLI provider, two equal reviewers and a bad mode, saving nothing', () => {
    const { uc, record, save } = build();
    expect(uc.execute('proj', { mode: 'always', reviewers: ['ghost'] })).toMatchObject({ accepted: false });
    expect(uc.execute('proj', { mode: 'always', reviewers: ['apiagent'] })).toMatchObject({ accepted: false });
    expect(uc.execute('proj', { mode: 'always', reviewers: ['pi', 'pi'] })).toMatchObject({ accepted: false });
    expect(uc.execute('proj', { mode: 'sometimes' } as never)).toMatchObject({ accepted: false });
    expect(uc.execute('', { mode: 'off' })).toMatchObject({ accepted: false });
    expect(record.dualReview).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
  });
});
