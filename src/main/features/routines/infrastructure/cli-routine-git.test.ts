import { describe, expect, it } from 'vitest';
import { WORK_STATUS_ARGS } from '../../../shared/worktree-work';
import {
  boundedOutput, classifyGitFailure, createCliRoutineGit, redact, type ExecFn, type ExecResult,
} from './cli-routine-git';

type Call = { cmd: string; args: readonly string[]; cwd: string; timeoutMs: number };

function scripted(answer: (c: Call) => Partial<ExecResult>) {
  const calls: Call[] = [];
  const exec: ExecFn = async (cmd, args, opts) => {
    const c = { cmd, args, cwd: opts.cwd, timeoutMs: opts.timeoutMs };
    calls.push(c);
    return { code: 0, stdout: '', stderr: '', ...answer(c) };
  };
  const removed: string[][] = [];
  const git = createCliRoutineGit({ exec, removeWorktree: (...a) => { removed.push(a); } });
  return { git, calls, removed };
}

describe('classifyGitFailure', () => {
  it.each([
    ['commit', 'husky - pre-commit hook exited with code 1', 'hook'],
    ['commit', 'lint-staged failed', 'hook'],
    ['commit', 'fatal: Unable to create index.lock', 'other'],
    ['push', "fatal: 'origin' does not appear to be a git repository", 'no-remote'],
    ['push', 'fatal: No configured push destination.', 'no-remote'],
    ['push', 'fatal: could not read Username for https://github.com: terminal prompts disabled', 'auth'],
    ['push', 'remote: Permission denied', 'auth'],
    ['push', 'error: failed to push some refs (pre-push hook declined)', 'hook'],
    ['push', '! [rejected] a -> a (non-fast-forward)', 'conflict'],
    ['push', 'something else', 'other'],
    ['pr', 'gh: command not found', 'no-gh'],
    ['pr', 'To get started with GitHub CLI, please run: gh auth login', 'no-gh'],
    ['pr', 'HTTP 403: forbidden', 'auth'],
    ['pr', 'a pull request already exists', 'other'],
  ] as const)('%s: %j -> %s', (stage, output, expected) => {
    expect(classifyGitFailure(stage, output)).toBe(expected);
  });
});

describe('redact / boundedOutput', () => {
  it('hides credentials embedded in URLs', () => {
    expect(redact('remote: https://user:ghp_SECRET@github.com/o/r.git')).toBe('remote: https://***@github.com/o/r.git');
  });

  it('keeps the END of long output (where the failure is) and stays bounded', () => {
    const out = boundedOutput({ code: 1, stdout: '', stderr: `${'x'.repeat(9000)}THE-REAL-ERROR` });
    expect(out.length).toBeLessThanOrEqual(4000);
    expect(out.endsWith('THE-REAL-ERROR')).toBe(true);
  });
});

describe('createCliRoutineGit', () => {
  it('commitAll stages everything and commits with the message; hooks are never bypassed; argument arrays only', async () => {
    const { git, calls } = scripted(() => ({}));
    expect(await git.commitAll('/wt', 'routine: n')).toEqual({ ok: true, output: '' });
    expect(calls.map((c) => [c.cmd, ...c.args])).toEqual([['git', 'add', '-A'], ['git', 'commit', '-m', 'routine: n']]);
    expect(calls.flatMap((c) => c.args)).not.toContain('--no-verify');
    expect(calls.every((c) => c.cwd === '/wt' && c.timeoutMs > 0)).toBe(true);
  });

  it('a failing commit comes back classified (hook) with bounded, redacted output', async () => {
    const { git } = scripted((c) => (c.args[0] === 'commit' ? { code: 1, stderr: 'husky - pre-commit hook exited with code 1' } : {}));
    expect(await git.commitAll('/wt', 'm')).toMatchObject({ ok: false, reason: 'hook' });
  });

  it('a failing `git add` is a failed commit step, and no commit is attempted', async () => {
    const { git, calls } = scripted((c) => (c.args[0] === 'add' ? { code: 1, stderr: 'fatal: boom' } : {}));
    expect((await git.commitAll('/wt', 'm')).ok).toBe(false);
    expect(calls.some((c) => c.args[0] === 'commit')).toBe(false);
  });

  it('push uses `-u origin <branch>`', async () => {
    const { git, calls } = scripted(() => ({}));
    await git.push('/wt', 'devia/session-x');
    expect([calls[0]!.cmd, ...calls[0]!.args]).toEqual(['git', 'push', '-u', 'origin', 'devia/session-x']);
  });

  it('openPr runs gh with the branch as head and returns the PR URL it printed', async () => {
    const { git, calls } = scripted(() => ({ stdout: 'Creating pull request...\nhttps://github.com/o/r/pull/12\n' }));
    const r = await git.openPr('/wt', { branch: 'b', title: 'T', body: 'B' });
    expect(r).toMatchObject({ ok: true, url: 'https://github.com/o/r/pull/12' });
    expect([calls[0]!.cmd, ...calls[0]!.args]).toEqual(['gh', 'pr', 'create', '--head', 'b', '--title', 'T', '--body', 'B']);
  });

  it('openPr reports a missing gh as no-gh', async () => {
    const { git } = scripted(() => ({ code: 1, stderr: 'gh: command not found' }));
    expect(await git.openPr('/wt', { branch: 'b', title: 'T', body: 'B' })).toMatchObject({ ok: false, reason: 'no-gh' });
  });

  it('status: dirty from porcelain, ahead from rev-list; a failing status means "maybe dirty", a failing count means unknown', async () => {
    const dirty = scripted((c) => (c.args[0] === 'status' ? { stdout: ' M a.txt\n' } : { stdout: '3\n' }));
    expect(await dirty.git.status('/wt', 'base')).toEqual({ dirty: true, ahead: 3 });
    const clean = scripted((c) => (c.args[0] === 'status' ? { stdout: '' } : { stdout: '0\n' }));
    expect(await clean.git.status('/wt', 'base')).toEqual({ dirty: false, ahead: 0 });
    const broken = scripted(() => ({ code: 1, stderr: 'index locked' }));
    expect(await broken.git.status('/wt', 'base')).toEqual({ dirty: true, ahead: null });
    const noBase = scripted(() => ({ stdout: '' }));
    expect(await noBase.git.status('/wt', undefined)).toEqual({ dirty: false, ahead: null });
  });

  it('removeWorktree delegates to the injected cleanup', () => {
    const { git, removed } = scripted(() => ({}));
    git.removeWorktree('proj', 's1', 'devia/session-s1');
    expect(removed).toEqual([['proj', 's1', 'devia/session-s1']]);
  });

  it('status asks for untracked files and submodules whatever the repo config says', async () => {
    const calls: Array<readonly string[]> = [];
    const git = createCliRoutineGit({
      exec: async (_cmd, args) => {
        calls.push(args);
        return { code: 0, stdout: '', stderr: '' };
      },
      removeWorktree: () => undefined,
    });
    await git.status('/wt', undefined);
    expect(calls[0]).toEqual(WORK_STATUS_ARGS);
  });

  it('signs the commit and the pull request body when the co-author signature is on (S-121)', async () => {
    const TRAILER = 'Co-authored-by: Devia <contact@devia.rocks>';
    const run = async (on: boolean) => {
      const calls: Array<readonly string[]> = [];
      const git = createCliRoutineGit({
        exec: async (_cmd, args) => {
          calls.push(args);
          return { code: 0, stdout: '', stderr: '' };
        },
        removeWorktree: () => undefined,
        coauthor: () => on,
      });
      await git.commitAll('/wt', 'routine: n');
      await git.openPr('/wt', { branch: 'b', title: 't', body: 'text' });
      return { commit: calls[1], body: calls[2]?.at(-1) };
    };
    expect(await run(true)).toEqual({ commit: ['commit', '-m', 'routine: n', '-m', TRAILER], body: `text\n\n${TRAILER}` });
    expect(await run(false)).toEqual({ commit: ['commit', '-m', 'routine: n'], body: 'text' });
  });
});
