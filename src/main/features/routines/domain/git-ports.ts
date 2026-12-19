export type GitFailReason = 'hook' | 'conflict' | 'auth' | 'no-remote' | 'no-gh' | 'other';

export type GitStep =
  | { ok: true; output: string }
  | { ok: false; output: string; reason: GitFailReason };

/**
 * The git/gh operations a routine's finalization needs (S-86). Every call is an argument
 * array (no shell), has a timeout, never prompts for credentials and returns a bounded,
 * redacted `output`. Implemented by `cli-routine-git.ts`.
 */
export interface RoutineGit {
  /** `ahead` is null when git could not say (then the work is assumed to exist). */
  status(worktree: string, baseSha: string | undefined): Promise<{ dirty: boolean; ahead: number | null }>;
  /** `git diff --stat <baseSha>..HEAD` for the PR body ('' when unavailable). */
  diffStat(worktree: string, baseSha: string | undefined): Promise<string>;
  /** `git add -A && git commit -m …`: hooks run, they are never bypassed. */
  commitAll(worktree: string, message: string): Promise<GitStep>;
  /** `git push -u origin <branch>`. */
  push(worktree: string, branch: string): Promise<GitStep>;
  /** `gh pr create --head <branch> …`; the base is the repository's default branch. */
  openPr(worktree: string, o: { branch: string; title: string; body: string }): Promise<GitStep & { url?: string }>;
  /** Removes the worktree AND its local branch. */
  removeWorktree(project: string, sessionId: string, branch: string): void;
}
