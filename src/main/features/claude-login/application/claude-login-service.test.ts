import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClaudeLoginService, type LoginProcess } from './claude-login-service';

const URL = 'https://claude.com/cai/oauth/authorize?code=true&client_id=abc&state=xyz';
const CODE = 'AbCdEfGhIjKlMnOpQrStUv#1234567890abcdefghij';

class FakeProcess implements LoginProcess {
  written: string[] = [];
  killed = false;
  private out: Array<(c: string) => void> = [];
  private exits: Array<(code: number | null) => void> = [];
  private errors: Array<(code: string) => void> = [];
  onOutput(cb: (c: string) => void): void { this.out.push(cb); }
  onExit(cb: (code: number | null) => void): void { this.exits.push(cb); }
  onError(cb: (code: string) => void): void { this.errors.push(cb); }
  write(data: string): void { this.written.push(data); }
  kill(): void { this.killed = true; }
  emit(chunk: string): void { this.out.forEach((cb) => cb(chunk)); }
  exit(code: number | null): void { this.exits.forEach((cb) => cb(code)); }
  fail(code: string): void { this.errors.forEach((cb) => cb(code)); }
}

function setup(status: { loggedIn: boolean; email?: string } = { loggedIn: true, email: 'a@b.c' }) {
  const procs: FakeProcess[] = [];
  const spawn = vi.fn(() => {
    const p = new FakeProcess();
    procs.push(p);
    return p;
  });
  const readStatus = vi.fn(async () => status);
  const service = new ClaudeLoginService({ spawn, readStatus });
  return { service, spawn, readStatus, procs };
}

const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('ClaudeLoginService.start', () => {
  it('spawns once and resolves with the URL, even when it arrives in two chunks', async () => {
    const { service, spawn, procs } = setup();
    const started = service.start();
    procs[0]!.emit('Opening browser to sign in…\nIf the browser didn\'t open, visit: ');
    procs[0]!.emit(`\u001b]8;;${URL}\u0007\u001b[94m${URL}\u001b[39m\u001b]8;;\u0007\nPaste code here if prompted > `);
    await expect(started).resolves.toEqual({ ok: true, url: URL });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('returns busy while a login is pending and does not spawn again', async () => {
    const { service, spawn, procs } = setup();
    const first = service.start();
    procs[0]!.emit(URL);
    await first;
    await expect(service.start()).resolves.toEqual({ ok: false, error: 'busy' });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('gives up with no_url and kills the process when no URL shows up in 15 s', async () => {
    const { service, procs } = setup();
    const started = service.start();
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(started).resolves.toEqual({ ok: false, error: 'no_url' });
    expect(procs[0]!.killed).toBe(true);
  });

  it('returns not_installed when spawn throws ENOENT', async () => {
    const service = new ClaudeLoginService({
      spawn: () => { throw Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' }); },
      readStatus: async () => ({ loggedIn: false }),
    });
    await expect(service.start()).resolves.toEqual({ ok: false, error: 'not_installed' });
  });

  it('returns not_installed when the process reports ENOENT asynchronously', async () => {
    const { service, procs } = setup();
    const started = service.start();
    procs[0]!.fail('ENOENT');
    procs[0]!.exit(null);
    await expect(started).resolves.toEqual({ ok: false, error: 'not_installed' });
  });

  it('returns spawn_failed when the process exits before printing a URL, and frees the slot', async () => {
    const { service, procs, spawn } = setup();
    const started = service.start();
    procs[0]!.exit(1);
    await expect(started).resolves.toEqual({ ok: false, error: 'spawn_failed' });
    const again = service.start();
    expect(spawn).toHaveBeenCalledTimes(2);
    procs[1]!.emit(URL);
    await expect(again).resolves.toEqual({ ok: true, url: URL });
  });
});

describe('ClaudeLoginService.submitCode', () => {
  async function waitingForCode(status?: { loggedIn: boolean; email?: string }) {
    const ctx = setup(status);
    const started = ctx.service.start();
    ctx.procs[0]!.emit(URL);
    await started;
    return ctx;
  }

  it('writes the trimmed code plus newline and succeeds when the CLI exits 0 and status says loggedIn', async () => {
    const { service, procs, readStatus } = await waitingForCode();
    const submitted = service.submitCode(`  ${CODE}\n`);
    expect(procs[0]!.written).toEqual([`${CODE}\n`]);
    procs[0]!.exit(0);
    await expect(submitted).resolves.toEqual({ ok: true, email: 'a@b.c' });
    expect(readStatus).toHaveBeenCalledOnce();
  });

  it('is rejected when the CLI exits non-zero, and a new login can start afterwards', async () => {
    const { service, procs, spawn } = await waitingForCode();
    const submitted = service.submitCode(CODE);
    procs[0]!.exit(1);
    await expect(submitted).resolves.toEqual({ ok: false, error: 'rejected' });
    const again = service.start();
    expect(spawn).toHaveBeenCalledTimes(2);
    procs[1]!.emit(URL);
    await expect(again).resolves.toEqual({ ok: true, url: URL });
  });

  it('is rejected when the CLI exits 0 but status still says logged out', async () => {
    const { service, procs } = await waitingForCode({ loggedIn: false });
    const submitted = service.submitCode(CODE);
    procs[0]!.exit(0);
    await expect(submitted).resolves.toEqual({ ok: false, error: 'rejected' });
  });

  it('is rejected and kills the process when a wrong code leaves the CLI waiting for 30 s', async () => {
    const { service, procs, spawn } = await waitingForCode();
    const submitted = service.submitCode(CODE);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(submitted).resolves.toEqual({ ok: false, error: 'rejected' });
    expect(procs[0]!.killed).toBe(true);
    const again = service.start();
    expect(spawn).toHaveBeenCalledTimes(2);
    procs[1]!.emit(URL);
    await expect(again).resolves.toEqual({ ok: true, url: URL });
  });

  it('returns no_session when there is no login in progress', async () => {
    const { service, procs } = setup();
    await expect(service.submitCode(CODE)).resolves.toEqual({ ok: false, error: 'no_session' });
    expect(procs).toHaveLength(0);
  });

  it('after the 10 min timeout kills the process and answers timeout once', async () => {
    const { service, procs } = await waitingForCode();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(procs[0]!.killed).toBe(true);
    await expect(service.submitCode(CODE)).resolves.toEqual({ ok: false, error: 'timeout' });
    await expect(service.submitCode(CODE)).resolves.toEqual({ ok: false, error: 'no_session' });
  });

  it('answers process_exited when the CLI dies while waiting for the code', async () => {
    const { service, procs } = await waitingForCode();
    procs[0]!.exit(1);
    await flush();
    await expect(service.submitCode(CODE)).resolves.toEqual({ ok: false, error: 'process_exited' });
  });

  it('only ever hands the code to the process: status takes no arguments and results never echo it', async () => {
    const { service, procs, readStatus } = await waitingForCode();
    const submitted = service.submitCode(CODE);
    procs[0]!.exit(0);
    const result = await submitted;
    expect(readStatus).toHaveBeenCalledWith();
    expect(JSON.stringify(result)).not.toContain(CODE);
  });
});

describe('ClaudeLoginService.cancel', () => {
  it('kills the process and frees the slot', async () => {
    const { service, procs } = setup();
    const started = service.start();
    procs[0]!.emit(URL);
    await started;
    service.cancel();
    expect(procs[0]!.killed).toBe(true);
    await expect(service.submitCode(CODE)).resolves.toEqual({ ok: false, error: 'no_session' });
    const again = service.start();
    procs[1]!.emit(URL);
    await expect(again).resolves.toEqual({ ok: true, url: URL });
  });

  it('resolves a pending submit as process_exited', async () => {
    const { service, procs } = setup();
    const started = service.start();
    procs[0]!.emit(URL);
    await started;
    const submitted = service.submitCode(CODE);
    service.cancel();
    await expect(submitted).resolves.toEqual({ ok: false, error: 'process_exited' });
  });
});
