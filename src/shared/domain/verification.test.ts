import { describe, expect, it } from 'vitest';

import {
  decideClose,
  parseProjectVerification,
  type ProjectVerification,
  type VerificationReceipt,
} from './verification';

const cfg = (mode: 'warn' | 'block'): ProjectVerification => ({
  mode,
  commands: [{ id: 'test', label: 'Tests', command: 'npm', args: ['test'] }],
});

const receipt = (commit: string, passed: boolean): VerificationReceipt => ({
  taskId: 'T-1',
  commit,
  checkedAt: '2026-11-30T00:00:00.000Z',
  passed,
  results: [],
});

describe('decideClose', () => {
  it('allows a project with no verification configured', () => {
    expect(decideClose(undefined, undefined, 'abc')).toEqual({ allow: true, status: 'not_configured' });
    expect(decideClose({ mode: 'block', commands: [] }, undefined, 'abc')).toEqual({
      allow: true,
      status: 'not_configured',
    });
  });

  it('warn mode always allows and reports the status', () => {
    expect(decideClose(cfg('warn'), undefined, 'abc')).toEqual({ allow: true, status: 'unverified' });
    expect(decideClose(cfg('warn'), receipt('abc', true), 'abc')).toEqual({ allow: true, status: 'verified' });
    expect(decideClose(cfg('warn'), receipt('abc', false), 'abc')).toEqual({ allow: true, status: 'failed' });
    expect(decideClose(cfg('warn'), receipt('old', true), 'abc')).toEqual({ allow: true, status: 'unverified' });
  });

  it('block mode refuses without a green receipt for the current commit', () => {
    for (const r of [undefined, receipt('old', true), receipt('abc', false)]) {
      const verdict = decideClose(cfg('block'), r, 'abc');
      expect(verdict.allow).toBe(false);
      if (!verdict.allow) expect(verdict.reason).toContain('kanban_verify_task');
    }
    expect(decideClose(cfg('block'), receipt('abc', true), 'abc')).toEqual({ allow: true, status: 'verified' });
  });

  it('block mode refuses when the head commit is unknown', () => {
    expect(decideClose(cfg('block'), receipt('abc', true), undefined).allow).toBe(false);
  });
});

describe('parseProjectVerification', () => {
  const valid = { mode: 'warn', commands: [{ id: 'a', label: 'A', command: 'npm', args: ['run', 'x'] }] };

  it('accepts a valid object', () => {
    expect(parseProjectVerification(valid)).toEqual(valid);
  });

  it('rejects anything malformed as a whole', () => {
    expect(parseProjectVerification({ ...valid, mode: 'strict' })).toBeUndefined();
    expect(parseProjectVerification({ ...valid, commands: [{ ...valid.commands[0], command: '' }] })).toBeUndefined();
    expect(parseProjectVerification({ ...valid, commands: [{ ...valid.commands[0], id: 1 }] })).toBeUndefined();
    expect(parseProjectVerification({ ...valid, commands: [{ ...valid.commands[0], args: 'x' }] })).toBeUndefined();
    expect(parseProjectVerification({ ...valid, commands: [{ ...valid.commands[0], args: [1] }] })).toBeUndefined();
    expect(parseProjectVerification({ ...valid, commands: [valid.commands[0], valid.commands[0]] })).toBeUndefined();
    expect(parseProjectVerification('nope')).toBeUndefined();
    expect(parseProjectVerification(null)).toBeUndefined();
  });
});
