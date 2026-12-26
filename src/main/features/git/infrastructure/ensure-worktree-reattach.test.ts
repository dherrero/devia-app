import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorktreeRef } from '../domain/worktree-ref';
import { ensureWorktreeSync, reattachWorktreeSync } from './cli-git-worktree-manager';

// Real git: the worktree folder is gone but the session branch survived.
let root: string;
let ref: WorktreeRef;

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-wt-')));
  const base = path.join(root, 'repo');
  fs.mkdirSync(base);
  git(base, 'init', '-q');
  git(base, 'config', 'user.email', 't@t.t');
  git(base, 'config', 'user.name', 't');
  git(base, 'commit', '-q', '--allow-empty', '-m', 'first');
  ref = { baseProject: base, sessionId: 's1', worktreeDir: path.join(root, 'wt', 's1'), branch: 'devia/session-s1' };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

/** A worktree with one commit of its own, whose folder then disappears. */
function lostWorktree(): string {
  ensureWorktreeSync(ref);
  git(ref.worktreeDir, 'commit', '-q', '--allow-empty', '-m', 'session work');
  const head = git(ref.worktreeDir, 'rev-parse', 'HEAD');
  fs.rmSync(ref.worktreeDir, { recursive: true, force: true });
  return head;
}

describe('ensureWorktreeSync with a lost folder', () => {
  it.each([
    ['still registered', (): void => undefined],
    ['already pruned', (): void => { git(ref.baseProject, 'worktree', 'prune'); }],
  ])('reattaches the branch and keeps its commits (%s)', (_name, arrange) => {
    const head = lostWorktree();
    arrange();
    expect(ensureWorktreeSync(ref)).toEqual({ ok: true, created: false });
    expect(git(ref.worktreeDir, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('reports an error when the branch is checked out elsewhere', () => {
    lostWorktree();
    git(ref.baseProject, 'worktree', 'prune');
    git(ref.baseProject, 'checkout', '-q', ref.branch);
    expect(ensureWorktreeSync(ref)).toEqual({ ok: false, code: 'branch-exists' });
  });

  it('reattaches a lost folder that git still has registered', () => {
    const head = lostWorktree();
    expect(reattachWorktreeSync(ref)).toBe(true);
    expect(git(ref.worktreeDir, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('does not take a leftover folder that is not a checkout for a worktree', () => {
    lostWorktree();
    fs.mkdirSync(ref.worktreeDir, { recursive: true });
    fs.writeFileSync(path.join(ref.worktreeDir, 'leftover.txt'), 'x');
    expect(reattachWorktreeSync(ref)).toBe(false);
    expect(ensureWorktreeSync(ref).ok).toBe(false);
  });
});
