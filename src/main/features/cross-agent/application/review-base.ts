import type { GitRunner } from '../infrastructure/git-runner';

const NAMES = ['dev', 'develop', 'main', 'master'];
/** Remote-tracking refs first: a local branch can be moved by the author to shrink the range. */
const FALLBACKS = [...NAMES.map((n) => `origin/${n}`), ...NAMES];

/**
 * Where the controller's work starts: the merge-base of HEAD with the project's
 * default branch (origin/HEAD, else the usual names). A candidate whose
 * merge-base is HEAD itself means the controller is ON that branch, so the range
 * would be empty: the next candidate is tried, and `null` asks the caller for an
 * explicit base.
 */
export function mergeBaseWithDefault(git: GitRunner, cwd: string): string | null {
  const head = git.run(cwd, ['rev-parse', 'HEAD']);
  if (!head.ok || head.stdout.length === 0) return null;
  const candidates: string[] = [];
  const origin = git.run(cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (origin.ok && origin.stdout.length > 0) candidates.push(origin.stdout);
  candidates.push(...FALLBACKS);
  for (const candidate of candidates) {
    const base = git.run(cwd, ['merge-base', 'HEAD', candidate]);
    if (base.ok && base.stdout.length > 0 && base.stdout !== head.stdout) return base.stdout;
  }
  return null;
}
