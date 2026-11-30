import { describe, expect, it } from 'vitest';

import type { GitResult, GitRunner } from '../infrastructure/git-runner';
import { mergeBaseWithDefault } from './review-base';

const ok = (stdout: string): GitResult => ({ ok: true, stdout, stderr: '' });
const fail: GitResult = { ok: false, stdout: '', stderr: 'nope' };

function git(table: Record<string, GitResult>): GitRunner & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    run: (_cwd, args) => {
      const key = args.join(' ');
      calls.push(key);
      return table[key] ?? fail;
    },
  };
}

describe('mergeBaseWithDefault', () => {
  it('uses origin/HEAD when it exists', () => {
    const g = git({
      'rev-parse HEAD': ok('head1'),
      'symbolic-ref --quiet --short refs/remotes/origin/HEAD': ok('origin/main'),
      'merge-base HEAD origin/main': ok('base1'),
    });
    expect(mergeBaseWithDefault(g, '/p')).toBe('base1');
  });

  it('prefers remote-tracking refs over local branches the author can move', () => {
    const g = git({
      'rev-parse HEAD': ok('head1'),
      'merge-base HEAD origin/dev': ok('remote-base'),
      'merge-base HEAD dev': ok('moved-local-base'),
    });
    expect(mergeBaseWithDefault(g, '/p')).toBe('remote-base');
  });

  it('falls back to dev, develop, main, master in that order', () => {
    const g = git({ 'rev-parse HEAD': ok('head1'), 'merge-base HEAD develop': ok('base2'), 'merge-base HEAD main': ok('base3') });
    expect(mergeBaseWithDefault(g, '/p')).toBe('base2');
  });

  it('skips a candidate whose merge-base is HEAD itself (we are ON the default branch)', () => {
    const g = git({ 'rev-parse HEAD': ok('head1'), 'merge-base HEAD dev': ok('head1'), 'merge-base HEAD main': ok('base3') });
    expect(mergeBaseWithDefault(g, '/p')).toBe('base3');
  });

  it('is null when nothing yields a base, or HEAD is unreadable', () => {
    expect(mergeBaseWithDefault(git({ 'rev-parse HEAD': ok('head1') }), '/p')).toBeNull();
    expect(mergeBaseWithDefault(git({}), '/p')).toBeNull();
  });
});
