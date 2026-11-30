import { execFileSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  parseProjectVerification,
  type ProjectVerification,
  type VerificationCommand,
  type VerificationResultEntry,
} from '../../../../shared/domain/verification';
import { runVerification } from './run-verification';

const CONFIG_FILENAME = 'devia-app.config.json';

/** What the kanban tools need from the outside world, so they stay testable. */
/** `'invalid'` = a configuration exists for this project but cannot be trusted: never treat it as "not configured". */
export type LoadedVerification = ProjectVerification | undefined | 'invalid';

export interface VerificationPorts {
  load(): LoadedVerification;
  /** HEAD, plus a marker of the working tree when it differs from HEAD, so a receipt covers the code that was tested. */
  head(): string | undefined;
  run(commands: VerificationCommand[]): Promise<VerificationResultEntry[]>;
  now(): string;
}

/**
 * The MCP server is a separate process, so it reads the user's config from
 * disk. No file or no entry for this project means "not configured"; an entry
 * (or file) that is present but unusable is `'invalid'`, so a damaged config
 * can never silently switch the gate off.
 */
export function loadProjectVerification(deviaDir: string, projectPath: string): LoadedVerification {
  let text: string;
  try {
    text = fs.readFileSync(path.join(deviaDir, CONFIG_FILENAME), 'utf8');
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : 'invalid';
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return 'invalid';
  }
  if (!raw || typeof raw !== 'object') return 'invalid';
  const verification = (raw as Record<string, unknown>)['verification'];
  if (verification === undefined) return undefined;
  if (!verification || typeof verification !== 'object') return 'invalid';
  const projects = (verification as Record<string, unknown>)['projects'];
  if (!projects || typeof projects !== 'object') return 'invalid';
  const wanted = path.resolve(projectPath);
  const key = Object.keys(projects).find((k) => k === projectPath || path.resolve(k) === wanted);
  if (key === undefined) return undefined;
  return parseProjectVerification((projects as Record<string, unknown>)[key]) ?? 'invalid';
}

function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 16 * 1024 * 1024,
    ...(env ? { env } : {}),
  }).trim();
}

/** HEAD sha, or `<sha>+<tree>` when the working tree (tracked or not, minus ignored files) differs from HEAD. */
function treeIdentity(cwd: string): string | undefined {
  try {
    const sha = git(cwd, ['rev-parse', 'HEAD']);
    if (!sha) return undefined;
    const headTree = git(cwd, ['rev-parse', 'HEAD^{tree}']);
    const index = path.join(os.tmpdir(), `devia-verify-index-${crypto.randomUUID()}`);
    try {
      const env = { ...process.env, GIT_INDEX_FILE: index };
      git(cwd, ['read-tree', 'HEAD'], env);
      git(cwd, ['add', '-A'], env);
      const tree = git(cwd, ['write-tree'], env);
      return tree === headTree ? sha : `${sha}+${tree.slice(0, 12)}`;
    } finally {
      fs.rmSync(index, { force: true });
    }
  } catch {
    return undefined;
  }
}

export function createVerificationPorts(args: {
  deviaDir: string;
  projectPath: string;
  cwd: string;
  baseEnv: NodeJS.ProcessEnv;
}): VerificationPorts {
  const allowedRoots = [args.projectPath, path.join(args.deviaDir, 'worktrees')];
  return {
    load: () => loadProjectVerification(args.deviaDir, args.projectPath),
    head: () => treeIdentity(args.cwd),
    run: (commands) =>
      runVerification({
        cwd: args.cwd,
        allowedRoots,
        logDir: path.join(args.deviaDir, 'verification-logs'),
        commands,
        baseEnv: args.baseEnv,
      }),
    now: () => new Date().toISOString(),
  };
}
