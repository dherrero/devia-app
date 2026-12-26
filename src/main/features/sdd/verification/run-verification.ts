import { execFile, spawn } from 'node:child_process';
import { trackProcess } from '../../../shared/process/process-tree';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { VerificationCommand, VerificationResultEntry } from '../../../../shared/domain/verification';
import { redactSecrets } from '../../../shared/redact-secrets';

export interface RunVerificationOptions {
  cwd: string;
  /** Directories the run may happen in: the base checkout and Devia's worktrees. */
  allowedRoots: string[];
  /**
   * Where full output logs go. Must be a directory Devia owns (under the
   * Devia dir), never a path inside the cwd, which the agent controls.
   */
  logDir: string;
  commands: VerificationCommand[];
  /** Per command. Default 10 minutes. */
  timeoutMs?: number;
  /** Source of the few variables the child may see; everything else is dropped. */
  baseEnv: NodeJS.ProcessEnv;
}

const DEFAULT_TIMEOUT_MS = 600_000;
const MAX_LOG_BYTES = 5 * 1024 * 1024;
/** What we keep in memory to build the tail, whatever the log says. */
const TAIL_KEEP_BYTES = 64 * 1024;
const TAIL_LINES = 20;
const TAIL_LINE_CHARS = 500;
const REDACT_LINE_CHARS = 8000;
const TAIL_TOTAL_CHARS = 4096;
const KILL_GRACE_MS = 2_000;

/** Same idea as the agents' allowlist: identity and toolchain paths, never credentials. */
const ENV_ALLOWLIST: ReadonlyArray<string> = [
  'PATH', 'HOME', 'USER', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'COLORTERM', 'NO_COLOR', 'FORCE_COLOR', 'CI',
  'SystemRoot', 'ComSpec', 'PATHEXT',
];

/** Kept here for callers and tests of the runner; the implementation is shared. */
export { redactSecrets };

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
    return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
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

function buildTail(bytes: Buffer, truncatedHead: boolean): string {
  let lines = bytes.toString('utf8').split('\n');
  if (truncatedHead) lines = lines.slice(1); // the first line is cut mid-way
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  // Bound the work before redacting, so a pathological line cannot stall the server.
  const recent = lines.slice(-TAIL_LINES).map((l) => redactSecrets(l.slice(0, REDACT_LINE_CHARS)));
  const capped = recent.map((l) => (l.length > TAIL_LINE_CHARS ? `${l.slice(0, TAIL_LINE_CHARS)}…` : l));
  const text = capped.join('\n');
  return text.length > TAIL_TOTAL_CHARS ? text.slice(-TAIL_TOTAL_CHARS) : text;
}

function openLog(logDir: string, id: string): { path: string; stream: fs.WriteStream | null } {
  const logPath = path.join(
    logDir,
    `verify-${id.replace(/[^A-Za-z0-9_-]/g, '_')}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}.log`,
  );
  try {
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    // 'wx': never follow or reuse something that already exists at that name.
    return { path: logPath, stream: fs.createWriteStream(logPath, { flags: 'wx', mode: 0o600 }) };
  } catch {
    return { path: logPath, stream: null };
  }
}

function runOne(
  cmd: VerificationCommand,
  cwd: string,
  logDir: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<VerificationResultEntry> {
  return new Promise((resolve) => {
    const started = Date.now();
    const log = openLog(logDir, cmd.id);
    let logOk = log.stream !== null;
    log.stream?.on('error', () => {
      logOk = false; // a log we cannot write must never take the server down
    });
    const hash = crypto.createHash('sha256');
    let written = 0;
    let tailBytes: Buffer = Buffer.alloc(0);
    let tailTruncated = false;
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
      if (settled || written >= MAX_LOG_BYTES) return;
      const room = MAX_LOG_BYTES - written;
      const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
      written += part.length;
      hash.update(part);
      if (logOk) log.stream?.write(part);
      tailBytes = Buffer.concat([tailBytes, part]);
      if (tailBytes.length > TAIL_KEEP_BYTES) {
        tailBytes = tailBytes.subarray(tailBytes.length - TAIL_KEEP_BYTES);
        tailTruncated = true;
      }
      if (written >= MAX_LOG_BYTES) {
        const note = Buffer.from('\n[output truncated]\n');
        hash.update(note);
        if (logOk) log.stream?.write(note);
      }
    };
    trackProcess(child);
    child.stdout.on('data', sink);
    child.stderr.on('data', sink);

    const finish = (exitCode: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.off('data', sink);
      child.stderr.off('data', sink);
      child.stdout.destroy();
      child.stderr.destroy();
      const done = (): void =>
        resolve({
          id: cmd.id,
          exitCode,
          timedOut,
          durationMs: Date.now() - started,
          outputDigest: hash.digest('hex'),
          tail: buildTail(tailBytes, tailTruncated),
          logPath: log.path,
        });
      const stream = log.stream;
      if (!stream || !logOk || stream.destroyed) {
        done();
        return;
      }
      stream.once('close', done);
      stream.end();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
      setTimeout(() => finish(null), KILL_GRACE_MS).unref();
    }, timeoutMs);

    child.on('error', (err) => {
      sink(Buffer.from(`spawn failed: ${err.message}\n`));
      finish(null);
    });
    child.on('close', (code) => finish(timedOut ? null : code));
  });
}

/** Runs the project's fixed commands one after another; a failure does not stop the next one. */
export async function runVerification(opts: RunVerificationOptions): Promise<VerificationResultEntry[]> {
  if (!isContained(opts.cwd, opts.allowedRoots)) throw new Error('cwd not allowed');
  const cwd = fs.realpathSync(opts.cwd);
  const env = buildEnv(opts.baseEnv);
  const results: VerificationResultEntry[] = [];
  for (const cmd of opts.commands) {
    results.push(await runOne(cmd, cwd, opts.logDir, env, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  }
  return results;
}
