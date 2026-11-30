import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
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
export interface VerificationPorts {
  load(): ProjectVerification | undefined;
  head(): string | undefined;
  run(commands: VerificationCommand[]): Promise<VerificationResultEntry[]>;
  now(): string;
}

/**
 * The MCP server is a separate process, so it reads the user's config from
 * disk. Anything that is not exactly a valid entry means "not configured".
 */
export function loadProjectVerification(deviaDir: string, projectPath: string): ProjectVerification | undefined {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(path.join(deviaDir, CONFIG_FILENAME), 'utf8'));
    if (!raw || typeof raw !== 'object') return undefined;
    const verification = (raw as Record<string, unknown>)['verification'];
    if (!verification || typeof verification !== 'object') return undefined;
    const projects = (verification as Record<string, unknown>)['projects'];
    if (!projects || typeof projects !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(projects, projectPath)) return undefined;
    return parseProjectVerification((projects as Record<string, unknown>)[projectPath]);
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
    head: () => {
      try {
        const out = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: args.cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const sha = out.trim();
        return sha.length > 0 ? sha : undefined;
      } catch {
        return undefined;
      }
    },
    run: (commands) => runVerification({ cwd: args.cwd, allowedRoots, commands, baseEnv: args.baseEnv }),
    now: () => new Date().toISOString(),
  };
}
