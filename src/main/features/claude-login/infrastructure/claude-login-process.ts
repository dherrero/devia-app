import { execFile, spawn } from 'node:child_process';
import { claudeAgentDef } from '../../cli-adapters/infrastructure/defs/claude';
import { killProcessTree } from '../../cli-adapters/infrastructure/kill-tree';
import { buildSpawnEnv } from '../../cli-adapters/infrastructure/spawn-env';
import { createCommandInvocation } from '../../cli-adapters/infrastructure/spawn-invocation';
import type { LoginProcess } from '../application/claude-login-service';

export interface SpawnLoginOptions {
  /** Overridable so a test can stand a real child in for the CLI. */
  readonly command?: string;
  readonly args?: readonly string[];
}

/**
 * `claude auth login --claudeai` over plain pipes. BROWSER points at `true` so the
 * CLI prints its URL instead of opening a browser on a machine nobody is sitting at.
 */
export function spawnLoginProcess(options: SpawnLoginOptions = {}): LoginProcess {
  const { env } = buildSpawnEnv(claudeAgentDef, {});
  if (process.platform !== 'win32') env['BROWSER'] = '/usr/bin/true';
  const command = options.command ?? claudeAgentDef.bin;
  const invocation = createCommandInvocation({ command, args: [...(options.args ?? ['auth', 'login', '--claudeai'])], env });
  const child = spawn(invocation.command, invocation.args, {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
  });
  child.stdin.on('error', () => undefined);
  return {
    onOutput(cb) {
      child.stdout.on('data', (chunk: Buffer) => cb(chunk.toString('utf8')));
      child.stderr.on('data', (chunk: Buffer) => cb(chunk.toString('utf8')));
    },
    onExit(cb) {
      child.on('close', (code) => cb(code));
    },
    onError(cb) {
      child.on('error', (err: NodeJS.ErrnoException) => cb(err.code ?? 'UNKNOWN'));
    },
    write(data) {
      child.stdin.write(data);
    },
    kill() {
      killProcessTree(child.pid, invocation.command !== command, () => child.kill());
    },
  };
}

export function parseAuthStatus(stdout: string): { loggedIn: boolean; email?: string } {
  try {
    const parsed: unknown = JSON.parse(stdout);
    if (parsed === null || typeof parsed !== 'object') return { loggedIn: false };
    const { loggedIn, email } = parsed as { loggedIn?: unknown; email?: unknown };
    return { loggedIn: loggedIn === true, ...(typeof email === 'string' && email.length > 0 && { email }) };
  } catch {
    return { loggedIn: false };
  }
}

/** Runs `claude auth status`; any failure reads as logged out. Never logs the output. */
export function readClaudeAuthStatus(): Promise<{ loggedIn: boolean; email?: string }> {
  const { env } = buildSpawnEnv(claudeAgentDef, {});
  const invocation = createCommandInvocation({ command: claudeAgentDef.bin, args: ['auth', 'status'], env });
  return new Promise((resolve) => {
    execFile(
      invocation.command,
      invocation.args,
      { env, encoding: 'utf8', timeout: 10_000, maxBuffer: 256 * 1024, windowsHide: true, windowsVerbatimArguments: invocation.windowsVerbatimArguments },
      (err, stdout) => resolve(err ? { loggedIn: false } : parseAuthStatus(stdout)),
    );
  });
}
