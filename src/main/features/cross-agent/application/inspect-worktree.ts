import type { GitRunner } from '../infrastructure/git-runner';

/**
 * Files Devia writes into an agent's working directory when it launches it
 * (the per-run MCP config of Codex, OpenCode, Gemini, Cursor, Qwen, Pi, Claude…).
 * They appear AFTER a reviewer's worktree was inspected and are not the
 * reviewer's doing, so they must not make it look "modified".
 */
export const DEVIA_WRITTEN_PATHS: readonly string[] = [
  'opencode.json',
  '.mcp.json',
  '.codex',
  '.gemini',
  '.cursor',
  '.qwen',
  '.pi',
  '.claude/settings.local.json',
];

/**
 * HEAD and whether TRACKED files changed in a worktree (S-69). Untracked files
 * are ignored on purpose: builds, test runs and the launcher leave them, and
 * they cannot alter the commits under review. What a reviewer must not do is
 * move HEAD or edit tracked files.
 */
export function inspectWorktree(git: GitRunner, cwd: string): { head: string | null; dirty: boolean } {
  const head = git.run(cwd, ['rev-parse', 'HEAD']);
  const status = git.run(cwd, [
    'status',
    '--porcelain',
    '--untracked-files=no',
    '--',
    '.',
    ...DEVIA_WRITTEN_PATHS.map((p) => `:(exclude)${p}`),
  ]);
  return {
    head: head.ok && head.stdout.length > 0 ? head.stdout : null,
    dirty: status.stdout.length > 0,
  };
}
