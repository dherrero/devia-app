import { execFile, spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { VerificationCommand, VerificationResultEntry } from '../../../../shared/domain/verification';

export interface RunVerificationOptions {
  cwd: string;
  /** Directories the run may happen in: the base checkout and Devia's worktrees. */
  allowedRoots: string[];
  commands: VerificationCommand[];
  /** Per command. Default 10 minutes. */
  timeoutMs?: number;
  /** Source of the few variables the child may see; everything else is dropped. */
  baseEnv: NodeJS.ProcessEnv;
}

const DEFAULT_TIMEOUT_MS = 600_000;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const TAIL_LINES = 20;
const KILL_GRACE_MS = 2_000;

/** Same idea as the agents' allowlist: identity and toolchain paths, never credentials. */
const ENV_ALLOWLIST: ReadonlyArray<string> = [
  'PATH', 'HOME', 'USER', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR', 'CI',
  'SystemRoot', 'ComSpec', 'PATHEXT',
];

const SECRET_LINE = /\b([A-Za-z0-9_.-]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)[A-Za-z0-9_.-]*)\s*([=:])\s*\S+/gi;

export function redactSecrets(text: string): string {
  return text.replace(SECRET_LINE, '$1$2[redacted]');
}

function real(p: string): string | undefined {
  try {
    return fs.realpathSync(p);
  } catch {
    return undefined;
  }
}

/** True when the REAL path of `cwd` is a root or lies inside one (symlinks and `..` resolved). */
export function isContained(cwd: string, roots: string[]): boolean {
  const target = real(cwd);
  if (!target) return false;
  return roots.some((root) => {
    const r = real(root);
    if (!r) return false;
    const rel = path.relative(r, target);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

function buildEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ENV_ALLOWLIST) {
    const value = base[key];
    if (typeof value === 'string') env[key] = value;
  }
  return env;
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    execFile('taskkill', ['/T', '/F', '/PID', String(pid)], () => undefined);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

function logDir(cwd: string): string {
  const dir = path.join(cwd, '.devia', 'review');
  fs.mkdirSync(dir, { recursive: true });
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
  return dir;
}

function runOne(
  cmd: VerificationCommand,
  cwd: string,
  dir: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<VerificationResultEntry> {
  const logPath = path.join(dir, `verify-${cmd.id.replace(/[^A-Za-z0-9_-]/g, '_')}-${Date.now()}.log`);
  return new Promise((resolve) => {
    const started = Date.now();
    const out = fs.createWriteStream(logPath);
    let written = 0;
    let timedOut = false;
    let settled = false;
    const child = spawn(cmd.command, cmd.args, {
      cwd,
      env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const sink = (chunk: Buffer): void => {
      if (written >= MAX_LOG_BYTES) return;
      const room = MAX_LOG_BYTES - written;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      written += part.length;
      out.write(part);
      if (written >= MAX_LOG_BYTES) out.write('\n[output truncated]\n');
    };
    child.stdout.on('data', sink);
    child.stderr.on('data', sink);

    const finish = (exitCode: number | null, spawnError?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (spawnError) out.write(`${spawnError}\n`);
      out.end(() => {
        const raw = fs.readFileSync(logPath, 'utf8');
        const lines = redactSecrets(raw).split('\n');
        while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
        resolve({
          id: cmd.id,
          exitCode,
          timedOut,
          durationMs: Date.now() - started,
          outputDigest: crypto.createHash('sha256').update(raw).digest('hex'),
          tail: lines.slice(-TAIL_LINES).join('\n'),
          logPath,
        });
      });
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      setTimeout(() => finish(null), KILL_GRACE_MS).unref();
    }, timeoutMs);

    child.on('error', (err) => finish(null, `spawn failed: ${err.message}`));
    child.on('close', (code) => finish(timedOut ? null : code));
  });
}

/** Runs the project's fixed commands one after another; a failure does not stop the next one. */
export async function runVerification(opts: RunVerificationOptions): Promise<VerificationResultEntry[]> {
  if (!isContained(opts.cwd, opts.allowedRoots)) throw new Error('cwd not allowed');
  const cwd = fs.realpathSync(opts.cwd);
  const dir = logDir(cwd);
  const env = buildEnv(opts.baseEnv);
  const results: VerificationResultEntry[] = [];
  for (const cmd of opts.commands) {
    results.push(await runOne(cmd, cwd, dir, env, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  }
  return results;
}
