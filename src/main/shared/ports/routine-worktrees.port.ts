/** Where an isolated routine run lives (S-86). */
export type PreparedWorktree =
  | { ok: true; workdir: string; branch: string; /** HEAD the worktree started from. */ baseSha?: string }
  | { ok: false; reason: string };

export interface FinishedWorktree {
  /** The worktree (and its branch) is still there: the run produced something. */
  kept: boolean;
  branch: string;
  /** Uncommitted work was saved as a commit on the branch so it survives a restart. */
  committed: boolean;
  /** Work is still uncommitted (the snapshot commit failed): it is only in the worktree folder. */
  uncommitted: boolean;
}

/**
 * Implemented in the composition root over the git feature; consumed by the routines
 * runner so it never imports the git feature. `project` is the workspace-relative key.
 */
export interface RoutineWorktrees {
  /** Creates the run's worktree from the base checkout. A failure must NOT fall back to the base checkout. */
  prepare(project: string, sessionId: string): PreparedWorktree;
  /**
   * After the run: removes the worktree AND its branch when nothing was produced (clean tree,
   * no commits); otherwise keeps both, snapshotting uncommitted work into a commit first.
   * Async because that commit runs the repository's hooks. A failed commit keeps the folder.
   */
  finish(project: string, sessionId: string, ctx: { routineName: string; at: number }): Promise<FinishedWorktree>;
}
