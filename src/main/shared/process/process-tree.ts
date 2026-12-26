/**
 * Stopping a child for real: agents, shells and test runners start processes of
 * their own, so the whole group is signalled, SIGKILL follows SIGTERM, and what
 * is still alive is known when the app quits.
 */
import { execFile } from 'node:child_process';

/** Spawn option `detached`: the child leads a group that can be signalled whole. */
export const SPAWN_IN_GROUP = process.platform !== 'win32';
export const KILL_GRACE_MS = 5_000;

export interface Killable {
  readonly pid?: number | undefined;
  kill(signal?: NodeJS.Signals): unknown;
}

type Tracked = Killable & { once(event: 'close' | 'error', listener: () => void): unknown };

const live = new Set<Tracked>();

export function trackProcess(child: Tracked): void {
  live.add(child);
  const forget = (): void => void live.delete(child);
  child.once('close', forget);
  child.once('error', forget);
}

export function signalTree(child: Killable, signal: NodeJS.Signals): void {
  const fallback = (): void => {
    try { child.kill(signal); } catch { /* already gone */ }
  };
  if (child.pid === undefined) return fallback();
  if (process.platform === 'win32') {
    execFile('taskkill', ['/T', '/F', '/PID', String(child.pid)], (err) => { if (err) fallback(); });
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    fallback(); // not a group leader
  }
}

/** SIGTERM now, SIGKILL after the grace period: not cancelled, a grandchild may outlive its parent. */
export function terminateTree(child: Killable, graceMs: number = KILL_GRACE_MS): void {
  signalTree(child, 'SIGTERM');
  setTimeout(() => signalTree(child, 'SIGKILL'), graceMs).unref?.();
}

export function liveProcessCount(): number {
  return live.size;
}

export function terminateTrackedProcesses(): void {
  for (const child of live) signalTree(child, 'SIGTERM');
}

export function killTrackedProcesses(): void {
  for (const child of live) signalTree(child, 'SIGKILL');
}

/** Resolves when every tracked child has closed, or after `timeoutMs`. */
export function waitForProcesses(timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const check = (): void => {
      if (live.size === 0 || Date.now() >= until) resolve();
      else setTimeout(check, 50);
    };
    check();
  });
}
