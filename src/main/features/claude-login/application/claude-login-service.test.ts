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

/** Starts a login and prints the URL; resolves with the session id the caller must present later. */
async function startLogin(ctx: ReturnType<typeof setup>, index = 0): Promise<string> {
  const started = ctx.service.start();
  ctx.procs[index]!.emit(`${URL}\n`);
  const result = await started;
  if (!result.ok) throw new Error(`start failed: ${result.error}`);
  return result.sessionId;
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
    await expect(started).resolves.toMatchObject({ ok: true, url: URL });
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('does not settle on a URL that a read boundary cut in the middle', async () => {
    const { service, procs } = setup();
    let settled = false;
    const started = service.start().then((r) => { settled = true; return r; });
    procs[0]!.emit(`visit: ${URL.slice(0, 40)}`);
    await flush();
    expect(settled).toBe(false);
    procs[0]!.emit(`${URL.slice(40)}\n`);
    await expect(started).resolves.toMatchObject({ ok: true, url: URL });
  });

  it('gives every login its own session id', async () => {
    const ctx = setup();
    const first = await startLogin(ctx);
    ctx.service.cancel(first);
    const second = await startLogin(ctx, 1);
    expect(first).not.toBe(second);
  });

  it('returns busy while a login is pending and does not spawn again', async () => {
    const ctx = setup();
    await startLogin(ctx);
    await expect(ctx.service.start()).resolves.toEqual({ ok: false, error: 'busy' });
    expect(ctx.spawn).toHaveBeenCalledTimes(1);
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
    const ctx = setup();
    const started = ctx.service.start();
    ctx.procs[0]!.exit(1);
    await expect(started).resolves.toEqual({ ok: false, error: 'spawn_failed' });
    const again = ctx.service.start();
    expect(ctx.spawn).toHaveBeenCalledTimes(2);
    ctx.procs[1]!.emit(`${URL}\n`);
    await expect(again).resolves.toMatchObject({ ok: true, url: URL });
  });
});

describe('ClaudeLoginService.submitCode', () => {
  it('writes the trimmed code plus newline and succeeds when the CLI exits 0 and status says loggedIn', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    const submitted = ctx.service.submitCode(sid, `  ${CODE}\n`);
    expect(ctx.procs[0]!.written).toEqual([`${CODE}\n`]);
    ctx.procs[0]!.exit(0);
    await expect(submitted).resolves.toEqual({ ok: true, email: 'a@b.c' });
    expect(ctx.readStatus).toHaveBeenCalledOnce();
  });

  it('is rejected when the CLI exits non-zero, and a new login can start afterwards', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    const submitted = ctx.service.submitCode(sid, CODE);
    ctx.procs[0]!.exit(1);
    await expect(submitted).resolves.toEqual({ ok: false, error: 'rejected' });
    const again = ctx.service.start();
    expect(ctx.spawn).toHaveBeenCalledTimes(2);
    ctx.procs[1]!.emit(`${URL}\n`);
    await expect(again).resolves.toMatchObject({ ok: true, url: URL });
  });

  it('is rejected when the CLI exits 0 but status still says logged out', async () => {
    const ctx = setup({ loggedIn: false });
    const sid = await startLogin(ctx);
    const submitted = ctx.service.submitCode(sid, CODE);
    ctx.procs[0]!.exit(0);
    await expect(submitted).resolves.toEqual({ ok: false, error: 'rejected' });
  });

  it('is rejected and kills the process when a wrong code leaves the CLI waiting for 30 s', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    const submitted = ctx.service.submitCode(sid, CODE);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(submitted).resolves.toEqual({ ok: false, error: 'rejected' });
    expect(ctx.procs[0]!.killed).toBe(true);
    const again = ctx.service.start();
    expect(ctx.spawn).toHaveBeenCalledTimes(2);
    ctx.procs[1]!.emit(`${URL}\n`);
    await expect(again).resolves.toMatchObject({ ok: true, url: URL });
  });

  it('returns no_session when there is no login in progress', async () => {
    const { service, procs } = setup();
    await expect(service.submitCode('nope', CODE)).resolves.toEqual({ ok: false, error: 'no_session' });
    expect(procs).toHaveLength(0);
  });

  it('refuses a session id that is not the live one and writes nothing to the process', async () => {
    const ctx = setup();
    await startLogin(ctx);
    await expect(ctx.service.submitCode('someone-elses-session', CODE)).resolves.toEqual({ ok: false, error: 'no_session' });
    expect(ctx.procs[0]!.written).toEqual([]);
    expect(ctx.procs[0]!.killed).toBe(false);
  });

  it('after the 10 min timeout kills the process and answers timeout once', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(ctx.procs[0]!.killed).toBe(true);
    await expect(ctx.service.submitCode(sid, CODE)).resolves.toEqual({ ok: false, error: 'timeout' });
    await expect(ctx.service.submitCode(sid, CODE)).resolves.toEqual({ ok: false, error: 'no_session' });
  });

  it('answers process_exited when the CLI dies while waiting for the code', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    ctx.procs[0]!.exit(1);
    await flush();
    await expect(ctx.service.submitCode(sid, CODE)).resolves.toEqual({ ok: false, error: 'process_exited' });
  });

  it('only ever hands the code to the process: status takes no arguments and results never echo it', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    const submitted = ctx.service.submitCode(sid, CODE);
    ctx.procs[0]!.exit(0);
    const result = await submitted;
    expect(ctx.readStatus).toHaveBeenCalledWith();
    expect(JSON.stringify(result)).not.toContain(CODE);
  });
});

describe('ClaudeLoginService.cancel', () => {
  it('kills the process and frees the slot', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    ctx.service.cancel(sid);
    expect(ctx.procs[0]!.killed).toBe(true);
    await expect(ctx.service.submitCode(sid, CODE)).resolves.toEqual({ ok: false, error: 'no_session' });
    const again = ctx.service.start();
    ctx.procs[1]!.emit(`${URL}\n`);
    await expect(again).resolves.toMatchObject({ ok: true, url: URL });
  });

  it('ignores a session id that is not the live one, so a stale dialog cannot kill another channel\'s login', async () => {
    const ctx = setup();
    await startLogin(ctx);
    ctx.service.cancel('someone-elses-session');
    expect(ctx.procs[0]!.killed).toBe(false);
  });

  it('without an id cancels whatever login is running (app quit)', async () => {
    const ctx = setup();
    await startLogin(ctx);
    ctx.service.cancel();
    expect(ctx.procs[0]!.killed).toBe(true);
  });

  it('resolves a pending submit as process_exited', async () => {
    const ctx = setup();
    const sid = await startLogin(ctx);
    const submitted = ctx.service.submitCode(sid, CODE);
    ctx.service.cancel(sid);
    await expect(submitted).resolves.toEqual({ ok: false, error: 'process_exited' });
  });
});
