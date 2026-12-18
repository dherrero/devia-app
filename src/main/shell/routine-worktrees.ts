import * as fs from 'node:fs';
import type { FinishedWorktree, PreparedWorktree, RoutineWorktrees } from '../shared/ports';
import { worktreeRefFor, type WorktreeRef } from '../features/git/domain/worktree-ref';
import type { GitRunner } from '../features/cross-agent/infrastructure/git-runner';

export interface RoutineWorktreesDeps {
  deviaDir: () => string;
  /** Absolute checkout of a workspace-relative project, or null when it is outside the workspace. */
  resolveBase: (project: string) => string | null;
  /** The git feature's worktree creation (branches off the configured base ref). */
  ensure: (ref: WorktreeRef) => { ok: true; created: boolean } | { ok: false; code: string };
  /** Removes the worktree and its branch (the git feature's session cleanup). */
  cleanup: (project: string, sessionId: string, branch: string) => unknown;
  git: GitRunner;
}

/**
 * The routines' view of git worktrees (S-86), over the git feature's own helpers.
 * Everything runs through `GitRunner` (argument arrays, no shell).
 */
export function createRoutineWorktrees(deps: RoutineWorktreesDeps): RoutineWorktrees {
  // Where each worktree started, to tell "produced something" from "untouched".
  const baseShas = new Map<string, string>();
  const refOf = (project: string, sessionId: string): WorktreeRef | null => {
    const base = deps.resolveBase(project);
    return base === null ? null : worktreeRefFor(deps.deviaDir(), base, sessionId);
  };

  return {
    prepare(project, sessionId): PreparedWorktree {
      const ref = refOf(project, sessionId);
      if (ref === null) return { ok: false, reason: 'The project is outside the workspace.' };
      const ensured = deps.ensure(ref);
      if (!ensured.ok) {
        return {
          ok: false,
          reason: `Could not create the worktree (${ensured.code}). It needs a git repository with at least one commit; uncheck the worktree option for this routine otherwise.`,
        };
      }
      const head = deps.git.run(ref.worktreeDir, ['rev-parse', 'HEAD']);
      if (head.ok) baseShas.set(sessionId, head.stdout);
      return { ok: true, workdir: ref.worktreeDir, branch: ref.branch, ...(head.ok && { baseSha: head.stdout }) };
    },

    finish(project, sessionId, ctx): FinishedWorktree {
      const ref = refOf(project, sessionId);
      const branch = ref?.branch ?? '';
      const baseSha = baseShas.get(sessionId);
      baseShas.delete(sessionId);
      const untouched: FinishedWorktree = { kept: false, branch, committed: false, uncommitted: false };
      if (ref === null || !fs.existsSync(ref.worktreeDir)) return untouched;

      const status = deps.git.run(ref.worktreeDir, ['status', '--porcelain']);
      const ahead = baseSha === undefined
        ? { ok: false as const, stdout: '', stderr: '' }
        : deps.git.run(ref.worktreeDir, ['rev-list', '--count', `${baseSha}..HEAD`]);
      // When git cannot tell, NOTHING is deleted: unknown means "maybe there is work".
      const dirty = !status.ok || status.stdout.length > 0;
      const commits = !ahead.ok || Number(ahead.stdout) > 0;
      if (!dirty && !commits) {
        deps.cleanup(project, sessionId, ref.branch);
        return untouched;
      }

      // Work was produced. A restart sweeps worktree folders (uncommitted changes would go with
      // them), so uncommitted work is snapshotted as a commit; the branch outlives the folder.
      let committed = false;
      let uncommitted = false;
      if (status.ok && status.stdout.length > 0) {
        const staged = deps.git.run(ref.worktreeDir, ['add', '-A']);
        const message = `routine: ${ctx.routineName} (${new Date(ctx.at).toISOString()})`;
        const commit = staged.ok ? deps.git.run(ref.worktreeDir, ['commit', '-m', message]) : staged;
        committed = commit.ok;
        uncommitted = !commit.ok;
      } else if (!status.ok) {
        uncommitted = true;
      }
      return { kept: true, branch: ref.branch, committed, uncommitted };
    },
  };
}
