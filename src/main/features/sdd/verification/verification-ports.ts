import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  parseProjectVerification,
  type ProjectVerification,
  type VerificationCommand,
  type VerificationResultEntry,
} from '../../../../shared/domain/verification';
import { treeIdentity } from '../../../shared/tree-identity';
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
