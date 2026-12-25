import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitResult, GitRunner } from '../features/cross-agent/infrastructure/git-runner';
import { worktreeRefFor } from '../features/git/domain/worktree-ref';
import { WORK_STATUS_ARGS } from '../shared/worktree-work';
import { createRoutineWorktrees, type RoutineWorktreesDeps } from './routine-worktrees';

const ok = (stdout = ''): GitResult => ({ ok: true, stdout, stderr: '' });
const fail = (stderr = 'boom'): GitResult => ({ ok: false, stdout: '', stderr });

let deviaDir: string;
const BASE = '/ws/proj';
const SID = 'sess-1';

beforeEach(() => { deviaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rwt-')); });
afterEach(() => fs.rmSync(deviaDir, { recursive: true, force: true }));

/** A scripted git: answers by the first git argument and records every call. */
function scriptedGit(answers: Record<string, GitResult | ((args: readonly string[]) => GitResult)>) {
  const calls: Array<{ cwd: string; args: readonly string[] }> = [];
  const git: GitRunner = {
    run(cwd, args) {
      calls.push({ cwd, args });
      const a = answers[args[0] ?? ''];
      return typeof a === 'function' ? a(args) : (a ?? ok());
    },
  };
  return { git, calls };
}

type CommitAll = RoutineWorktreesDeps['commitAll'];

function setup(git: GitRunner, over: { ensureOk?: boolean; resolveOk?: boolean; commitAll?: CommitAll } = {}) {
  const commitAll = vi.fn<CommitAll>(over.commitAll ?? (async () => ({ ok: true, output: '' })));
  const ref = worktreeRefFor(deviaDir, BASE, SID);
  const cleanup = vi.fn();
  const ensure = vi.fn(() =>
    over.ensureOk === false ? { ok: false as const, code: 'no-commits' } : { ok: true as const, created: true },
  );
  const wt = createRoutineWorktrees({
    deviaDir: () => deviaDir,
    resolveBase: (p) => (over.resolveOk === false ? null : p === 'proj' ? BASE : null),
    ensure,
    cleanup,
    git,
    commitAll,
  });
  /** The worktree folder exists once the git feature created it; simulate that. */
  const makeFolder = (): void => { fs.mkdirSync(ref.worktreeDir, { recursive: true }); };
  return { wt, ref, cleanup, ensure, makeFolder, commitAll };
}

describe('createRoutineWorktrees.prepare', () => {
  it('creates the worktree for the session under the base checkout and returns where it lives', () => {
    const { git } = scriptedGit({ 'rev-parse': ok('abc123') });
    const { wt, ref, ensure } = setup(git);
    expect(wt.prepare('proj', SID)).toEqual({ ok: true, workdir: ref.worktreeDir, branch: ref.branch, baseSha: 'abc123' });
    expect(ensure).toHaveBeenCalledWith(expect.objectContaining({ baseProject: BASE, sessionId: SID }));
  });

  it('fails with a readable reason when git cannot create it (no repo / no commits): never a silent fallback', () => {
    const { git } = scriptedGit({});
    const { wt } = setup(git, { ensureOk: false });
    const r = wt.prepare('proj', SID);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/no-commits.*uncheck the worktree option/s);
  });

  it('fails for a project outside the workspace', () => {
    const { git } = scriptedGit({});
    const { wt, ensure } = setup(git, { resolveOk: false });
    expect(wt.prepare('proj', SID).ok).toBe(false);
    expect(ensure).not.toHaveBeenCalled();
  });
});

describe('createRoutineWorktrees.finish', () => {
  const ctx = { routineName: 'Nightly', at: Date.UTC(2026, 11, 19, 3, 0, 0) };

  it('asks git for untracked files and submodules whatever the repo config says', async () => {
    const { git, calls } = scriptedGit({ 'rev-parse': ok('base'), status: ok(''), 'rev-list': ok('0') });
    const { wt, makeFolder } = setup(git);
    makeFolder();
    wt.prepare('proj', SID);
    await wt.finish('proj', SID, ctx);
    expect(calls.find((c) => c.args[0] === 'status')!.args).toEqual(WORK_STATUS_ARGS);
  });

  it('removes the worktree and branch when nothing was produced (clean tree, no commits)', async () => {
    const { git } = scriptedGit({ 'rev-parse': ok('base'), status: ok(''), 'rev-list': ok('0') });
    const { wt, cleanup, makeFolder, ref, commitAll } = setup(git);
    makeFolder();
    wt.prepare('proj', SID);
    expect(await wt.finish('proj', SID, ctx)).toEqual({ kept: false, branch: ref.branch, committed: false, uncommitted: false });
    expect(cleanup).toHaveBeenCalledWith('proj', SID, ref.branch);
    expect(commitAll).not.toHaveBeenCalled();
  });

  it('keeps it and snapshots uncommitted work as a commit on the branch', async () => {
    const { git } = scriptedGit({ 'rev-parse': ok('base'), status: ok(' M a.txt'), 'rev-list': ok('0') });
    const { wt, cleanup, makeFolder, ref, commitAll } = setup(git);
    makeFolder();
    wt.prepare('proj', SID);
    expect(await wt.finish('proj', SID, ctx)).toEqual({ kept: true, branch: ref.branch, committed: true, uncommitted: false });
    expect(cleanup).not.toHaveBeenCalled();
    expect(commitAll).toHaveBeenCalledWith(ref.worktreeDir, 'routine: Nightly (2026-12-19T03:00:00.000Z)');
  });

  it('keeps it without a new commit when the agent already committed and the tree is clean', async () => {
    const { git } = scriptedGit({ 'rev-parse': ok('base'), status: ok(''), 'rev-list': ok('2') });
    const { wt, cleanup, makeFolder, ref, commitAll } = setup(git);
    makeFolder();
    wt.prepare('proj', SID);
    expect(await wt.finish('proj', SID, ctx)).toEqual({ kept: true, branch: ref.branch, committed: false, uncommitted: false });
    expect(cleanup).not.toHaveBeenCalled();
    expect(commitAll).not.toHaveBeenCalled();
  });

  it.each([
    ['rejected by a hook', async () => ({ ok: false, output: 'pre-commit hook failed', reason: 'hook' as const })],
    ['that throws', async () => Promise.reject(new Error('spawn failed'))],
  ])('failed commit keeps the folder (%s) and flags the work as uncommitted', async (_name, commitAll) => {
    const { git } = scriptedGit({ 'rev-parse': ok('base'), status: ok(' M a.txt'), 'rev-list': ok('0') });
    const { wt, cleanup, makeFolder, ref } = setup(git, { commitAll });
    makeFolder();
    wt.prepare('proj', SID);
    expect(await wt.finish('proj', SID, ctx)).toEqual({ kept: true, branch: ref.branch, committed: false, uncommitted: true });
    expect(cleanup).not.toHaveBeenCalled();
    expect(fs.existsSync(ref.worktreeDir)).toBe(true);
  });

  it('when git cannot tell what happened, NOTHING is deleted', async () => {
    const { git } = scriptedGit({ 'rev-parse': ok('base'), status: fail('index locked'), 'rev-list': fail() });
    const { wt, cleanup, makeFolder } = setup(git);
    makeFolder();
    wt.prepare('proj', SID);
    const r = await wt.finish('proj', SID, ctx);
    expect(r.kept).toBe(true);
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('a worktree whose folder is already gone has nothing to keep or clean', async () => {
    const { git } = scriptedGit({ 'rev-parse': ok('base') });
    const { wt, cleanup } = setup(git);
    wt.prepare('proj', SID); // folder never created in this fake
    expect((await wt.finish('proj', SID, ctx)).kept).toBe(false);
    expect(cleanup).not.toHaveBeenCalled();
  });
});
