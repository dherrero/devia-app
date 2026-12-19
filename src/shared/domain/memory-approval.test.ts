import { describe, expect, it } from 'vitest';

import { PENDING_CAPS, normalizeProposalInput, parseRequireApprovalFlag } from './memory-approval';

describe('parseRequireApprovalFlag', () => {
  it('is off only for an explicit 0', () => {
    expect(parseRequireApprovalFlag(['--require-approval', '0'])).toBe(false);
  });
  it.each([[[]], [['--require-approval']], [['--require-approval', '1']], [['--require-approval', 'true']], [['--require-approval', '']], [['--require-approval', 'nope']], [['--require-approval', '00']], [['x', '0']]])(
    'is on for %j (fail closed)', (argv) => {
      expect(parseRequireApprovalFlag(argv as string[])).toBe(true);
    },
  );
});

describe('normalizeProposalInput', () => {
  const base = { scope: 'project' as const, type: 'decision' as const, title: 'Use X', content: 'because Y' };

  it('keeps the fields that identify the proposal and drops the rest', () => {
    const r = normalizeProposalInput({ ...base, agentId: 'claude', topicKey: 'k', project: 'p', sessionId: 's', evil: 'x' } as never);
    expect(r).toEqual({ ok: true, value: { scope: 'project', type: 'decision', title: 'Use X', content: 'because Y', agentId: 'claude', topicKey: 'k', project: 'p', sessionId: 's' } });
  });

  it('flattens control and bidirectional characters out of the title', () => {
    const r = normalizeProposalInput({ ...base, title: 'a\nb‮c\u0007d' });
    expect(r.ok && r.value.title).toBe('a bc d');
  });

  it('refuses an empty title and anything over the caps', () => {
    expect(normalizeProposalInput({ ...base, title: '   ' })).toEqual({ ok: false, reason: 'empty-title' });
    expect(normalizeProposalInput({ ...base, title: 'x'.repeat(PENDING_CAPS.maxTitle + 1) })).toEqual({ ok: false, reason: 'too-long' });
    expect(normalizeProposalInput({ ...base, content: 'x'.repeat(PENDING_CAPS.maxContent + 1) })).toEqual({ ok: false, reason: 'too-long' });
    expect(normalizeProposalInput({ ...base, content: 'x'.repeat(PENDING_CAPS.maxContent) }).ok).toBe(true);
  });

  it('treats an unknown type as manual and a non-string content as empty', () => {
    const r = normalizeProposalInput({ ...base, type: 'weird' as never, content: 7 as never });
    expect(r.ok && r.value.type).toBe('manual');
    expect(r.ok && r.value.content).toBe('');
  });
});

describe('what you see is what you approve (S-73 review)', () => {
  const base = { scope: 'project' as const, type: 'decision' as const, title: 'T', content: 'c' };

  it('strips invisible, bidirectional, tag and control characters from the content but keeps newlines and tabs', () => {
    const hidden = 'a‮b​c\u0007d­e؜f\u{E0041}g￹h⁦i';
    const r = normalizeProposalInput({ ...base, content: `line1\n\tline2 ${hidden}` });
    expect(r.ok && r.value.content).toBe('line1\n\tline2 abcdefghi');
  });

  it('flattens the same characters out of the title, astral tags included', () => {
    const r = normalizeProposalInput({ ...base, title: 'x\u{E0041}y؜z­' });
    expect(r.ok && r.value.title).toBe('xyz');
  });

  it('keeps ordinary text, accents and emoji untouched', () => {
    const r = normalizeProposalInput({ ...base, content: 'Decisión: usar ñ y 👍🏽 — ok' });
    expect(r.ok && r.value.content).toBe('Decisión: usar ñ y 👍🏽 — ok');
  });
});
