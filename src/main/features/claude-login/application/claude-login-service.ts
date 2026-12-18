import { randomUUID } from 'node:crypto';
import type { ClaudeLoginStartResult, ClaudeLoginSubmitResult } from '../../../../shared/domain/claude-login';
import type { ClaudeLoginPort } from '../../../shared/ports/claude-login.port';
import { extractAuthUrl } from './login-output';

export interface LoginProcess {
  onOutput(cb: (chunk: string) => void): void;
  onExit(cb: (code: number | null) => void): void;
  /** Spawn failures that arrive asynchronously (`ENOENT` when `claude` is not installed). */
  onError?(cb: (code: string) => void): void;
  write(data: string): void;
  kill(): void;
}

export interface ClaudeLoginDeps {
  spawn(): LoginProcess;
  readStatus(): Promise<{ loggedIn: boolean; email?: string }>;
  /** Whole login, from spawn to done. */
  timeoutMs?: number;
  /** How long the CLI gets to print its authorize URL. */
  urlTimeoutMs?: number;
  /** How long the CLI gets to exit after the code is written (a wrong code may leave it re-prompting). */
  verifyTimeoutMs?: number;
}

type Phase = 'waiting_url' | 'waiting_code' | 'verifying';

interface Session {
  readonly id: string;
  readonly proc: LoginProcess;
  phase: Phase;
  output: string;
  exited: boolean;
  spawnError: string | null;
  resolveStart: ((r: ClaudeLoginStartResult) => void) | null;
  resolveSubmit: ((r: ClaudeLoginSubmitResult) => void) | null;
  timers: ReturnType<typeof setTimeout>[];
  urlTimer: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_URL_TIMEOUT_MS = 15_000;
const DEFAULT_VERIFY_TIMEOUT_MS = 30_000;

/**
 * One `claude auth login` at a time. Success is decided by the CLI exiting 0 AND
 * `claude auth status` reporting loggedIn, never by parsing what the CLI prints.
 */
export class ClaudeLoginService implements ClaudeLoginPort {
  private session: Session | null = null;
  /** Why the last session ended without anyone asking, so the next submit can say so once. */
  private lastEnd: { readonly id: string; readonly reason: 'timeout' | 'exited' } | null = null;

  constructor(private readonly deps: ClaudeLoginDeps) {}

  start(): Promise<ClaudeLoginStartResult> {
    if (this.session !== null) return Promise.resolve({ ok: false, error: 'busy' });
    this.lastEnd = null;
    let proc: LoginProcess;
    try {
      proc = this.deps.spawn();
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      return Promise.resolve({ ok: false, error: code === 'ENOENT' ? 'not_installed' : 'spawn_failed' });
    }
    const session: Session = {
      id: randomUUID(),
      proc,
      phase: 'waiting_url',
      output: '',
      exited: false,
      spawnError: null,
      resolveStart: null,
      resolveSubmit: null,
      timers: [],
      urlTimer: null,
    };
    this.session = session;
    return new Promise<ClaudeLoginStartResult>((resolve) => {
      session.resolveStart = resolve;
      proc.onOutput((chunk) => this.handleOutput(session, chunk));
      proc.onExit((code) => this.handleExit(session, code));
      proc.onError?.((code) => { session.spawnError = code; });
      session.urlTimer = setTimeout(() => {
        this.settleStart(session, { ok: false, error: 'no_url' });
        this.end(session);
      }, this.deps.urlTimeoutMs ?? DEFAULT_URL_TIMEOUT_MS);
      session.timers.push(setTimeout(() => this.handleTimeout(session), this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS));
    });
  }

  submitCode(sessionId: string, code: string): Promise<ClaudeLoginSubmitResult> {
    const session = this.session;
    if (session === null) {
      const last = this.lastEnd;
      if (last !== null && last.id === sessionId) {
        this.lastEnd = null;
        return Promise.resolve({ ok: false, error: last.reason === 'timeout' ? 'timeout' : 'process_exited' });
      }
      return Promise.resolve({ ok: false, error: 'no_session' });
    }
    if (session.id !== sessionId || session.phase !== 'waiting_code') return Promise.resolve({ ok: false, error: 'no_session' });
    session.phase = 'verifying';
    return new Promise<ClaudeLoginSubmitResult>((resolve) => {
      session.resolveSubmit = resolve;
      session.timers.push(
        setTimeout(() => {
          this.settleSubmit(session, { ok: false, error: 'rejected' });
          this.end(session);
        }, this.deps.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS),
      );
      session.proc.write(`${code.trim()}\n`);
    });
  }

  cancel(sessionId?: string): void {
    const session = this.session;
    if (session === null || (sessionId !== undefined && session.id !== sessionId)) return;
    this.lastEnd = null;
    this.settleStart(session, { ok: false, error: 'spawn_failed' });
    this.settleSubmit(session, { ok: false, error: 'process_exited' });
    this.end(session);
  }

  private handleOutput(session: Session, chunk: string): void {
    if (this.session !== session || session.phase !== 'waiting_url') return;
    session.output += chunk;
    const url = extractAuthUrl(session.output);
    if (url === null) return;
    session.phase = 'waiting_code';
    if (session.urlTimer !== null) clearTimeout(session.urlTimer);
    session.urlTimer = null;
    this.settleStart(session, { ok: true, url, sessionId: session.id });
  }

  private handleExit(session: Session, code: number | null): void {
    if (this.session !== session) return;
    session.exited = true;
    if (session.phase === 'waiting_url') {
      this.settleStart(session, { ok: false, error: session.spawnError === 'ENOENT' ? 'not_installed' : 'spawn_failed' });
      this.end(session);
    } else if (session.phase === 'waiting_code') {
      this.lastEnd = { id: session.id, reason: 'exited' };
      this.end(session);
    } else {
      void this.verify(session, code);
    }
  }

  private async verify(session: Session, code: number | null): Promise<void> {
    let loggedIn = false;
    let email: string | undefined;
    try {
      const status = await this.deps.readStatus();
      loggedIn = status.loggedIn;
      email = status.email;
    } catch {
      loggedIn = false;
    }
    if (this.session !== session) return;
    this.end(session);
    this.settleSubmit(
      session,
      code === 0 && loggedIn ? { ok: true, ...(email !== undefined && { email }) } : { ok: false, error: 'rejected' },
    );
  }

  private handleTimeout(session: Session): void {
    if (this.session !== session) return;
    this.lastEnd = { id: session.id, reason: 'timeout' };
    this.settleSubmit(session, { ok: false, error: 'timeout' });
    this.end(session);
  }

  private settleStart(session: Session, result: ClaudeLoginStartResult): void {
    const resolve = session.resolveStart;
    session.resolveStart = null;
    resolve?.(result);
  }

  private settleSubmit(session: Session, result: ClaudeLoginSubmitResult): void {
    const resolve = session.resolveSubmit;
    session.resolveSubmit = null;
    resolve?.(result);
  }

  private end(session: Session): void {
    session.timers.forEach(clearTimeout);
    session.timers = [];
    if (session.urlTimer !== null) clearTimeout(session.urlTimer);
    session.urlTimer = null;
    if (this.session === session) this.session = null;
    if (!session.exited) {
      session.exited = true;
      session.proc.kill();
    }
  }
}
