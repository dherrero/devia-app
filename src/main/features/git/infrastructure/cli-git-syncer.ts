import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ConfigRepository } from '../../../shared/ports';
import type { GitSyncResult } from '../../../../shared/domain/git';
import type { GitSyncer } from '../domain/ports';
import { detectDefaultBranchLocal } from './cli-git-inspector';
import { execFileOnPath } from '../../cli-adapters/infrastructure/path-command';
import { mainText } from '../../../shared/i18n/main-text';

// Tail of the git stderr/stdout to surface in the toast if sync fails. Long
// enough to carry a useful error, short enough to stay readable.
const ERR_TAIL_LIMIT = 800;
const NETWORK_TIMEOUT_MS = 2 * 60 * 1000;

/** Off the main thread, bounded, and never stuck at a password prompt nobody sees. */
function git(args: string[], cwd: string): Promise<{ stdout: string }> {
  return execFileOnPath('git', args, {
    cwd,
    timeout: NETWORK_TIMEOUT_MS,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  });
}

export class CliGitSyncer implements GitSyncer {
  constructor(private readonly config: ConfigRepository) {}

  /** Git no longer blocks the app, so a second request must not run over the first. */
  private readonly running = new Map<string, Promise<GitSyncResult>>();

  sync(projectName: string): Promise<GitSyncResult> {
    return this.once(projectName, () => this.doSync(projectName));
  }

  pull(projectName: string): Promise<GitSyncResult> {
    return this.once(projectName, () => this.doPull(projectName));
  }

  private once(project: string, run: () => Promise<GitSyncResult>): Promise<GitSyncResult> {
    const current = this.running.get(project);
    if (current) return current;
    const next = run().finally(() => this.running.delete(project));
    this.running.set(project, next);
    return next;
  }

  private async doSync(projectName: string): Promise<GitSyncResult> {
    const { workspaceRoot } = this.config.get();
    if (!workspaceRoot) return { ok: false, message: mainText('main.workspace.notConfigured') };

    const cwd = path.join(workspaceRoot, projectName);
    if (!fs.existsSync(path.join(cwd, '.git'))) {
      return { ok: false, message: mainText('main.git.notRepo') };
    }

    // Local detection first; if origin/HEAD isn't set, fall through to a
    // remote query so the one-shot user action still works even when the
    // cached symbolic ref is missing (which happens after `git init` +
    // `git remote add origin` without a `git clone` or `git fetch`).
    const branch = detectDefaultBranchLocal(cwd) ?? await detectDefaultBranchRemote(cwd);
    if (!branch) {
      return { ok: false, message: mainText('main.git.noDefaultBranch') };
    }

    try {
      await git(['checkout', branch], cwd);
      await git(['pull', '--ff-only'], cwd);
      return { ok: true, branch, message: mainText('main.git.synced', { branch }) };
    } catch (err) {
      const e = err as { stderr?: string; stdout?: string; message: string };
      const raw = (e.stderr || e.stdout || e.message).trim();
      const tail = raw.slice(-ERR_TAIL_LIMIT);
      return { ok: false, branch, message: tail || mainText('main.git.syncFailed') };
    }
  }

  private async doPull(projectName: string): Promise<GitSyncResult> {
    const { workspaceRoot } = this.config.get();
    if (!workspaceRoot) return { ok: false, message: mainText('main.workspace.notConfigured') };

    // resolve (not join) so an absolute path is honoured as-is.
    const cwd = path.resolve(workspaceRoot, projectName);
    if (!fs.existsSync(path.join(cwd, '.git'))) {
      return { ok: false, message: mainText('main.git.notRepo') };
    }

    try {
      await git(['pull', '--ff-only'], cwd);
      return { ok: true, message: 'Pull completado.' };
    } catch (err) {
      const e = err as { stderr?: string; stdout?: string; message: string };
      const raw = (e.stderr || e.stdout || e.message).trim();
      const tail = raw.slice(-ERR_TAIL_LIMIT);
      return { ok: false, message: tail || mainText('main.git.pullFailed') };
    }
  }
}

// Remote fallback: queries origin without a full fetch. Slow (network), so
// only called from the user-triggered sync action — never from info().
async function detectDefaultBranchRemote(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await git(['ls-remote', '--symref', 'origin', 'HEAD'], cwd);
    const match = stdout.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD/m);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}
