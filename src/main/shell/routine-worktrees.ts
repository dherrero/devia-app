import * as fs from 'node:fs';
import { WORK_STATUS_ARGS } from '../shared/worktree-work';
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
  /** `add -A` + commit, async with a timeout long enough for the repository's hooks. */
  commitAll: (worktree: string, message: string) => Promise<{ ok: boolean }>;
}

/**
 * The routines' view of git worktrees (S-86), over the git feature's own helpers.
 * Quick reads run through `GitRunner`; the snapshot commit goes through `commitAll`, which does
 * not block the app while hooks run. Argument arrays only, no shell.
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

    async finish(project, sessionId, ctx): Promise<FinishedWorktree> {
      const ref = refOf(project, sessionId);
      const branch = ref?.branch ?? '';
      const baseSha = baseShas.get(sessionId);
      baseShas.delete(sessionId);
      const untouched: FinishedWorktree = { kept: false, branch, committed: false, uncommitted: false };
      if (ref === null || !fs.existsSync(ref.worktreeDir)) return untouched;

      const status = deps.git.run(ref.worktreeDir, WORK_STATUS_ARGS);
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

      // Work was produced: uncommitted work is snapshotted as a commit so it lives on the branch,
      // which outlives the folder.
      let committed = false;
      let uncommitted = false;
      if (status.ok && status.stdout.length > 0) {
        const message = `routine: ${ctx.routineName} (${new Date(ctx.at).toISOString()})`;
        committed = await deps.commitAll(ref.worktreeDir, message).then((r) => r.ok, () => false);
        uncommitted = !committed;
      } else if (!status.ok) {
        uncommitted = true;
      }
      return { kept: true, branch: ref.branch, committed, uncommitted };
    },
  };
}
