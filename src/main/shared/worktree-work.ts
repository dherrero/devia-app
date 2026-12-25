/**
 * Whether a worktree holds work that removing it would destroy. Shared by every
 * path that deletes a worktree on its own (startup sweep, worker integration).
 */

/** `--untracked-files=all` overrides a repo's `status.showUntrackedFiles=no`. */
export const WORK_STATUS_ARGS: readonly string[] = [
  'status', '--porcelain', '--untracked-files=all', '--ignore-submodules=none',
];

/** Files Devia itself writes when it launches an agent. Only ignored while UNTRACKED. */
const DEVIA_UNTRACKED = new Set([
  '.mcp.json',
  'opencode.json',
  '.codex/config.toml',
  '.gemini/settings.json',
  '.cursor/mcp.json',
  '.qwen/settings.json',
  '.pi/mcp.json',
  '.claude/settings.local.json',
]);

export function hasUncommittedWork(porcelain: string): boolean {
  return porcelain
    .split('\n')
    .filter((line) => line.length > 0)
    .some((line) => !(line.startsWith('?? ') && DEVIA_UNTRACKED.has(line.slice(3))));
}
