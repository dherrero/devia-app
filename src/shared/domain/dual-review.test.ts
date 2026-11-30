import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DUAL_REVIEW,
  combineVerdicts,
  pickReviewers,
  sanitizeDualReview,
  shouldOfferDualReview,
  type ReviewerOutcome,
} from './dual-review';

const outcome = (status: ReviewerOutcome['status'], trusted = true, agentId = 'a'): ReviewerOutcome => ({
  agentId,
  status,
  summary: 's',
  trusted,
});

describe('pickReviewers', () => {
  it('never returns the same agent twice, even when the project maps both to one agent', () => {
    const res = pickReviewers({ usable: ['claude', 'codex'], controllerAgent: 'claude', configured: ['x', 'x'] });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.agents[0]).not.toBe(res.agents[1]);
    const dup = pickReviewers({ usable: ['codex', 'gemini'], controllerAgent: 'claude', configured: ['codex', 'codex'] });
    expect(dup).toEqual({ ok: true, agents: ['codex', 'gemini'] });
  });

  it('refuses with fewer than two distinct usable agents', () => {
    const res = pickReviewers({ usable: ['claude'], controllerAgent: 'claude' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain('1');
    expect(pickReviewers({ usable: [], controllerAgent: 'claude' }).ok).toBe(false);
  });

  it('prefers agents other than the controller', () => {
    expect(pickReviewers({ usable: ['claude', 'codex', 'gemini'], controllerAgent: 'claude' })).toEqual({
      ok: true,
      agents: ['codex', 'gemini'],
    });
  });

  it('uses the controller agent only as a last resort', () => {
    expect(pickReviewers({ usable: ['claude', 'codex'], controllerAgent: 'claude' })).toEqual({
      ok: true,
      agents: ['codex', 'claude'],
    });
  });

  it('takes configured usable agents first, then the role reviewer, ignoring "main" and unusable ids', () => {
    expect(
      pickReviewers({ usable: ['claude', 'codex', 'gemini'], controllerAgent: 'claude', configured: ['gemini'], roleReviewer: 'codex' }),
    ).toEqual({ ok: true, agents: ['gemini', 'codex'] });
    expect(pickReviewers({ usable: ['claude', 'codex', 'gemini'], controllerAgent: 'claude', roleReviewer: 'main' })).toEqual({
      ok: true,
      agents: ['codex', 'gemini'],
    });
    expect(pickReviewers({ usable: ['claude', 'codex', 'gemini'], controllerAgent: 'claude', configured: ['ghost'] })).toEqual({
      ok: true,
      agents: ['codex', 'gemini'],
    });
  });
});

describe('combineVerdicts', () => {
  it('approves only when both are DONE and trusted', () => {
    expect(combineVerdicts(outcome('DONE'), outcome('DONE'))).toBe('approved');
  });
  it('reports concerns when nothing blocks but one has concerns', () => {
    expect(combineVerdicts(outcome('DONE'), outcome('DONE_WITH_CONCERNS'))).toBe('concerns');
    expect(combineVerdicts(outcome('DONE_WITH_CONCERNS'), outcome('DONE_WITH_CONCERNS'))).toBe('concerns');
  });
  it('is incomplete for anything that blocks, fails or is untrusted', () => {
    expect(combineVerdicts(outcome('DONE'), outcome('BLOCKED'))).toBe('incomplete');
    expect(combineVerdicts(outcome('NEEDS_CONTEXT'), outcome('DONE'))).toBe('incomplete');
    expect(combineVerdicts(outcome('DONE'), outcome('DONE', false))).toBe('incomplete');
    expect(combineVerdicts(outcome('FAILED'), outcome('FAILED'))).toBe('incomplete');
    expect(combineVerdicts(outcome('DONE_WITH_CONCERNS'), outcome('BLOCKED'))).toBe('incomplete');
  });
});

describe('sanitizeDualReview', () => {
  it('falls back to the default for anything malformed', () => {
    expect(sanitizeDualReview(null)).toEqual(DEFAULT_DUAL_REVIEW);
    expect(sanitizeDualReview({ mode: 'x' })).toEqual(DEFAULT_DUAL_REVIEW);
    expect(sanitizeDualReview('always')).toEqual(DEFAULT_DUAL_REVIEW);
  });
  it('dedupes and caps the reviewers at two, dropping non-strings', () => {
    expect(sanitizeDualReview({ mode: 'always', reviewers: ['a', 'a', 'b', 'c', 3, ''] })).toEqual({
      mode: 'always',
      reviewers: ['a', 'b'],
    });
  });
  it('omits an empty reviewers list', () => {
    expect(sanitizeDualReview({ mode: 'off', reviewers: [] })).toEqual({ mode: 'off' });
  });
});

describe('shouldOfferDualReview', () => {
  it('needs the feature on, a mode other than off and two distinct usable agents', () => {
    expect(shouldOfferDualReview({ crossAgentEnabled: true, mode: 'sensitive', distinctUsable: 2 })).toBe(true);
    expect(shouldOfferDualReview({ crossAgentEnabled: false, mode: 'sensitive', distinctUsable: 2 })).toBe(false);
    expect(shouldOfferDualReview({ crossAgentEnabled: true, mode: 'off', distinctUsable: 2 })).toBe(false);
    expect(shouldOfferDualReview({ crossAgentEnabled: true, mode: 'always', distinctUsable: 1 })).toBe(false);
  });
});
