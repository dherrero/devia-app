import { execFile } from 'node:child_process';
import { resolveOnPath } from '../../cli-adapters/infrastructure/detection/path-resolver';
import { DEVIA_COAUTHOR_TRAILER } from '../../../../shared/domain/coauthor';
import { WORK_STATUS_ARGS } from '../../../shared/worktree-work';
import type { GitFailReason, GitStep, RoutineGit } from '../domain/git-ports';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs a command with an argument array (never a shell). Injectable for tests. */
export type ExecFn = (
  cmd: string,
  args: readonly string[],
  opts: { cwd: string; timeoutMs: number },
) => Promise<ExecResult>;

const COMMIT_TIMEOUT_MS = 120_000; // hooks (lint, tests) can be slow
const PUSH_TIMEOUT_MS = 120_000;
const GH_TIMEOUT_MS = 60_000;
const QUICK_TIMEOUT_MS = 30_000;
const OUTPUT_CAP = 4000;

export const defaultExec: ExecFn = (cmd, args, opts) =>
  new Promise((resolve) => {
    execFile(
      // `gh` is not on the PATH of an app opened from the Finder.
      resolveOnPath(cmd) ?? cmd,
      [...args],
      {
        cwd: opts.cwd,
        timeout: opts.timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        // Never block on a credentials prompt: nobody is there to answer it.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GCM_INTERACTIVE: 'never' },
      },
      (error, stdout, stderr) => {
        const e = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
        if (!e) return resolve({ code: 0, stdout: String(stdout), stderr: String(stderr) });
        const spawnFailed = typeof e.code === 'string';
        resolve({
          code: typeof e.code === 'number' ? e.code : 1,
          stdout: String(stdout ?? ''),
          stderr: spawnFailed ? `${cmd}: ${e.code === 'ENOENT' ? 'command not found' : e.message}` : String(stderr || e.message),
        });
      },
    );
  });

/** Credentials inside a URL (`https://user:token@host`) never reach a log, a note or a prompt. */
export function redact(text: string): string {
  return text.replace(/(\w+:\/\/)[^@\s/]+@/g, '$1***@');
}

/** Bounded, redacted output: the END of the text is what explains a failure. */
export function boundedOutput(result: ExecResult): string {
  const text = redact(`${result.stderr}\n${result.stdout}`.trim());
  return text.length > OUTPUT_CAP ? text.slice(-OUTPUT_CAP) : text;
}

const HOOK_RE = /hook|pre-commit|pre-push|commit-msg|husky|lint-staged/i;
const AUTH_RE = /authentication failed|permission denied|could not read username|terminal prompts disabled|invalid credentials|\b40[13]\b|repository not found/i;
const NO_REMOTE_RE = /no configured push destination|does not appear to be a git repository|no such remote|no remote/i;
const NO_GH_RE = /command not found|gh auth login|not logged in|authentication required|to get started with github cli/i;
const CONFLICT_RE = /non-fast-forward|\[rejected\]|conflict|failed to push some refs/i;

/** Pure: what kind of failure a stage's output describes. */
export function classifyGitFailure(stage: 'commit' | 'push' | 'pr', output: string): GitFailReason {
  if (stage === 'pr') {
    if (NO_GH_RE.test(output)) return 'no-gh';
    if (AUTH_RE.test(output)) return 'auth';
    return 'other';
  }
  if (stage === 'commit') return HOOK_RE.test(output) ? 'hook' : 'other';
  if (NO_REMOTE_RE.test(output)) return 'no-remote';
  if (AUTH_RE.test(output)) return 'auth';
  if (HOOK_RE.test(output)) return 'hook';
  if (CONFLICT_RE.test(output)) return 'conflict';
  return 'other';
}

const PR_URL_RE = /https?:\/\/\S+\/pull\/\d+/;

export function createCliRoutineGit(deps: {
  exec?: ExecFn;
  removeWorktree: (project: string, sessionId: string, branch: string) => void;
  /** S-121: sign the commit and the pull request as co-authored by Devia. */
  coauthor?: () => boolean;
}): RoutineGit {
  const exec = deps.exec ?? defaultExec;
  const trailer = (): string | null => (deps.coauthor?.() ? DEVIA_COAUTHOR_TRAILER : null);

  const step = async (
    stage: 'commit' | 'push' | 'pr',
    cmd: string,
    args: readonly string[],
    cwd: string,
    timeoutMs: number,
  ): Promise<GitStep & { stdout: string }> => {
    const r = await exec(cmd, args, { cwd, timeoutMs });
    const output = boundedOutput(r);
    return r.code === 0
      ? { ok: true, output, stdout: r.stdout }
      : { ok: false, output, reason: classifyGitFailure(stage, output), stdout: r.stdout };
  };

  return {
    async status(worktree, baseSha) {
      const st = await exec('git', WORK_STATUS_ARGS, { cwd: worktree, timeoutMs: QUICK_TIMEOUT_MS });
      // Unknown means "maybe there is work": never conclude the tree is clean from a failure.
      const dirty = st.code !== 0 || st.stdout.trim().length > 0;
      let ahead: number | null = null;
      if (baseSha) {
        const n = await exec('git', ['rev-list', '--count', `${baseSha}..HEAD`], { cwd: worktree, timeoutMs: QUICK_TIMEOUT_MS });
        const parsed = Number(n.stdout.trim());
        ahead = n.code === 0 && Number.isInteger(parsed) ? parsed : null;
      }
      return { dirty, ahead };
    },

    async diffStat(worktree, baseSha) {
      if (!baseSha) return '';
      const r = await exec('git', ['diff', '--stat', `${baseSha}..HEAD`], { cwd: worktree, timeoutMs: QUICK_TIMEOUT_MS });
      return r.code === 0 ? redact(r.stdout.trim()).slice(-2000) : '';
    },

    async commitAll(worktree, message) {
      const add = await step('commit', 'git', ['add', '-A'], worktree, QUICK_TIMEOUT_MS);
      if (!add.ok) return { ok: false, output: add.output, reason: add.reason };
      // No `--no-verify`: a hook that rejects the commit is a failure to repair, not to skip.
      const sign = trailer();
      // A second `-m` is its own paragraph, which is what git reads as a trailer.
      const args = ['commit', '-m', message, ...(sign ? ['-m', sign] : [])];
      const commit = await step('commit', 'git', args, worktree, COMMIT_TIMEOUT_MS);
      return commit.ok ? { ok: true, output: commit.output } : { ok: false, output: commit.output, reason: commit.reason };
    },

    async push(worktree, branch) {
      const r = await step('push', 'git', ['push', '-u', 'origin', branch], worktree, PUSH_TIMEOUT_MS);
      return r.ok ? { ok: true, output: r.output } : { ok: false, output: r.output, reason: r.reason };
    },

    async openPr(worktree, o) {
      const sign = trailer();
      const body = sign ? `${o.body}\n\n${sign}` : o.body;
      const r = await step(
        'pr',
        'gh',
        ['pr', 'create', '--head', o.branch, '--title', o.title, '--body', body],
        worktree,
        GH_TIMEOUT_MS,
      );
      if (!r.ok) return { ok: false, output: r.output, reason: r.reason };
      const url = PR_URL_RE.exec(r.stdout)?.[0];
      return { ok: true, output: r.output, ...(url !== undefined && { url }) };
    },

    removeWorktree: deps.removeWorktree,
  };
}
