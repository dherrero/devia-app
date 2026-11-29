/**
 * Path hint under the project name in the chat header (T-668).
 *
 * The header used to print `~/<folder>` for every project, which is false whenever the workspace
 * is outside the home folder (external disk, /tmp, C:\). It now shows the REAL path: the
 * project path is relative to the workspace root, so the two are joined; a long one keeps its
 * tail (the part that tells projects apart) behind an ellipsis. The full path stays in the title.
 */
const MAX_SHOWN = 44;

function isAbsolutePath(p: string): boolean {
  return p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
}

export function fullProjectPath(workspaceRoot: string, projectPath: string): string {
  if (!projectPath) return workspaceRoot;
  if (!workspaceRoot || isAbsolutePath(projectPath)) return projectPath;
  const sep = workspaceRoot.includes('\\') && !workspaceRoot.includes('/') ? '\\' : '/';
  return `${workspaceRoot.replace(/[\\/]+$/, '')}${sep}${projectPath.replace(/^[\\/]+/, '')}`;
}

export function shortenPath(full: string, max = MAX_SHOWN): string {
  if (full.length <= max) return full;
  const parts = full.split(/([\\/])/); // keep separators
  let tail = '';
  for (let i = parts.length - 1; i >= 0; i--) {
    const next = (parts[i] ?? '') + tail;
    if (next.length + 1 > max) break;
    tail = next;
  }
  // A single segment longer than the budget: keep its end.
  if (tail === '' || /^[\\/]*$/.test(tail)) tail = full.slice(-(max - 1));
  return `…${tail}`;
}
