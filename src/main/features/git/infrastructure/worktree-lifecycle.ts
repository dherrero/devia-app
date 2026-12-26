import * as path from 'node:path';
import * as fs from 'node:fs';
import type { GitExecFn } from './cli-git-worktree-manager';
import { execFileSyncOnPath } from '../../cli-adapters/infrastructure/path-command';
import type { WorktreeRef } from '../domain/worktree-ref';
import { hasUncommittedWork, WORK_STATUS_ARGS } from '../../../shared/worktree-work';

// ---------------------------------------------------------------------------
// Injectable seams (defaulting to real fs + exec so the main path needs no args)
// ---------------------------------------------------------------------------

export interface FsOps {
  existsSync(p: string): boolean;
  readdirSync(p: string): string[];
}

function defaultExec(
  command: string,
  args: readonly string[],
  options: Parameters<GitExecFn>[2],
): Buffer {
  return execFileSyncOnPath(command, args, options) as Buffer;
}

const defaultFs: FsOps = {
  existsSync: (p) => fs.existsSync(p),
  readdirSync: (p) => fs.readdirSync(p) as string[],
};

// ---------------------------------------------------------------------------
// cleanupSession
// ---------------------------------------------------------------------------

export interface CleanupSessionResult {
  removed: boolean;
  branchDeleted: boolean;
}

/**
 * Removes one session's worktree (force) + prunes git admin refs, then
 * force-deletes the session branch.
 *
 * Both steps are best-effort: a failure in either is swallowed so callers
 * (T-143 panel-close flow) are never blocked. The return value records what
 * actually happened.
 *
 * Branch deletion is force (`-D`) because the session branch is an ephemeral
 * scratch branch. The merge-or-discard UX that decides whether to integrate
 * the work before deleting lives in T-143; this primitive is called only after
 * that decision has been made (or when sweeping orphans where no merge is
 * possible).
 */
export function cleanupSession(
  ref: WorktreeRef,
  exec: GitExecFn = defaultExec,
): CleanupSessionResult {
  let removed = false;
  let branchDeleted = false;

  try {
    exec('git', ['worktree', 'remove', '--force', ref.worktreeDir], {
      cwd: ref.baseProject,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    removed = true;
  } catch {
    // best-effort — directory may already be gone
  }

  try {
    exec('git', ['worktree', 'prune'], {
      cwd: ref.baseProject,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    // prune failures are non-fatal
  }

  try {
    exec('git', ['branch', '-D', ref.branch], {
      cwd: ref.baseProject,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    branchDeleted = true;
  } catch {
    // Branch may not exist (already merged/deleted), have unmerged commits, or
    // the repo may be in a detached state — none of these should fail cleanup.
  }

  return { removed, branchDeleted };
}

// ---------------------------------------------------------------------------
// sweepOrphans
// ---------------------------------------------------------------------------

export interface SweepOrphansResult {
  swept: string[];
}

/**
 * Removes worktree directories under `<deviaDir>/worktrees/` that are not
 * in `liveWorktreeDirs`.
 *
 * At cold startup `liveWorktreeDirs` is empty (no session has been restored
 * yet), so every leftover directory is treated as an orphan from a previous
 * crash/clean-close. T-143's layout persistence will later pass the set of
 * restored session dirs so that revived sessions are preserved.
 *
 * Runs regardless of the `worktreePerSession` flag: if the flag was previously
 * on and the user turned it off, the worktrees root may still contain
 * directories that need to be cleaned up on the next startup.
 *
 * An orphan is removed only when git can read it AND it holds no uncommitted
 * work. Anything else (modified or untracked files, a base repo that moved) is
 * left on disk: a leftover folder costs space, a wrong delete costs work.
 */
export function sweepOrphans(
  deviaDir: string,
  liveWorktreeDirs: ReadonlySet<string> = new Set(),
  exec: GitExecFn = defaultExec,
  fsOps: FsOps = defaultFs,
): SweepOrphansResult {
  const root = path.join(deviaDir, 'worktrees');
  if (!fsOps.existsSync(root)) return { swept: [] };

  const swept: string[] = [];

  let projectKeys: string[];
  try {
    projectKeys = fsOps.readdirSync(root);
  } catch {
    return { swept: [] };
  }

  for (const key of projectKeys) {
    const keyDir = path.join(root, key);
    let sessionIds: string[];
    try {
      sessionIds = fsOps.readdirSync(keyDir);
    } catch {
      continue;
    }

    for (const sid of sessionIds) {
      const worktreeDir = path.join(keyDir, sid);

      // A live session's worktree must not be touched.
      if (liveWorktreeDirs.has(worktreeDir)) continue;

      try {
        const run = (args: readonly string[], cwd: string): string =>
          exec('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();

        // --git-common-dir is <base>/.git, possibly relative to the worktree.
        const commonDirRaw = run(['-C', worktreeDir, 'rev-parse', '--git-common-dir'], worktreeDir).trim();
        const commonDirAbs = path.isAbsolute(commonDirRaw)
          ? commonDirRaw
          : path.resolve(worktreeDir, commonDirRaw);
        const baseProject = path.dirname(commonDirAbs);

        if (hasUncommittedWork(run(['-C', worktreeDir, ...WORK_STATUS_ARGS], worktreeDir))) continue;

        run(['worktree', 'remove', '--force', worktreeDir], baseProject);
        try {
          run(['worktree', 'prune'], baseProject);
        } catch {
          // prune failure after a successful remove is non-fatal
        }
      } catch {
        continue;
      }

      swept.push(worktreeDir);
    }
  }

  return { swept };
}
