import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { VerificationCommand } from '../../../../shared/domain/verification';
import { isContained, redactSecrets, runVerification } from './run-verification';

const node = (id: string, ...args: string[]): VerificationCommand => ({
  id,
  label: id,
  command: process.execPath,
  args,
});

describe('runVerification', () => {
  let root: string;
  let outside: string;
  let logDir: string;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'verif-root-')));
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'verif-out-')));
    logDir = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'verif-logs-'))), 'logs');
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    fs.chmodSync(path.dirname(logDir), 0o700);
    fs.rmSync(path.dirname(logDir), { recursive: true, force: true });
  });

  const run = (commands: VerificationCommand[], extra: { timeoutMs?: number; baseEnv?: NodeJS.ProcessEnv; cwd?: string } = {}) =>
    runVerification({
      cwd: extra.cwd ?? root,
      allowedRoots: [root],
      logDir,
      commands,
      baseEnv: extra.baseEnv ?? { PATH: process.env['PATH'] },
      ...(extra.timeoutMs !== undefined ? { timeoutMs: extra.timeoutMs } : {}),
    });

  it('runs a command, stores the full output in a self-ignoring log and a sha256 of it', async () => {
    const [r] = await run([node('ok', '-e', 'console.log("hello")')]);
    expect(r?.exitCode).toBe(0);
    expect(r?.timedOut).toBe(false);
    const log = fs.readFileSync(r?.logPath ?? '', 'utf8');
    expect(log).toContain('hello');
    expect(r?.outputDigest).toBe(crypto.createHash('sha256').update(log).digest('hex'));
    expect(path.dirname(r?.logPath ?? '')).toBe(logDir);
    expect(fs.existsSync(path.join(root, '.devia'))).toBe(false);
  });

  it('never writes through a .devia symlink planted in the cwd', async () => {
    fs.symlinkSync(outside, path.join(root, '.devia'));
    await run([node('ok', '-e', 'console.log("x")')]);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  it('survives a log directory it cannot write: the result still carries the digest and the tail', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return;
    fs.mkdirSync(logDir, { recursive: true });
    fs.chmodSync(logDir, 0o500);
    const [r] = await run([node('ok', '-e', 'console.log("still here")')]);
    expect(r?.exitCode).toBe(0);
    expect(r?.tail).toContain('still here');
    expect(r?.outputDigest).toMatch(/^[0-9a-f]{64}$/);
  });

  it('caps the tail: a single huge line cannot bloat the board', async () => {
    const [r] = await run([node('big', '-e', 'console.log("a".repeat(200000))')]);
    expect((r?.tail ?? '').length).toBeLessThanOrEqual(4096);
  });

  it('reports a non-zero exit and still runs the next command', async () => {
    const results = await run([node('bad', '-e', 'process.exit(3)'), node('good', '-e', '0')]);
    expect(results.map((r) => r.exitCode)).toEqual([3, 0]);
  });

  it('kills a command that outlives the timeout', async () => {
    const [r] = await run([node('hang', '-e', 'setInterval(() => {}, 1000)')], { timeoutMs: 300 });
    expect(r?.timedOut).toBe(true);
    expect(r?.exitCode).not.toBe(0);
  });

  it('passes args as argv: nothing is expanded by a shell', async () => {
    const [r] = await run([
      node('argv', '-e', 'console.log(process.argv.slice(1).join("|"))', 'a b', '$(echo x)', '; echo y'),
    ]);
    expect(r?.tail).toContain('a b|$(echo x)|; echo y');
  });

  it('refuses a cwd outside the allowed roots, including via .. and symlinks', async () => {
    await expect(run([node('x', '-e', '0')], { cwd: outside })).rejects.toThrow('cwd not allowed');
    await expect(run([node('x', '-e', '0')], { cwd: path.join(root, '..') })).rejects.toThrow('cwd not allowed');
    const link = path.join(root, 'link');
    fs.symlinkSync(outside, link);
    await expect(run([node('x', '-e', '0')], { cwd: link })).rejects.toThrow('cwd not allowed');
    expect(isContained(root, [root])).toBe(true);
    expect(isContained(outside, [root])).toBe(false);
  });

  it('does not leak the host environment and redacts secret-looking output', async () => {
    const [r] = await run(
      [node('env', '-e', 'console.log("seen=" + (process.env.SECRET_TOKEN ?? "none")); console.log("API_KEY=abc123")')],
      { baseEnv: { PATH: process.env['PATH'], SECRET_TOKEN: 's3cret' } },
    );
    expect(r?.tail).toContain('seen=none');
    expect(r?.tail).not.toContain('s3cret');
    expect(r?.tail).not.toContain('abc123');
  });

  it('keeps only the last 20 lines in the tail', async () => {
    const [r] = await run([node('many', '-e', 'for (let i = 1; i <= 50; i++) console.log("line" + i)')]);
    const lines = (r?.tail ?? '').split('\n').filter(Boolean);
    expect(lines).toHaveLength(20);
    expect(lines.at(-1)).toBe('line50');
  });
});

describe('redactSecrets', () => {
  const secrets: Array<[string, string]> = [
    ['{"apiKey": "abc123secretvalue"}', 'abc123secretvalue'],
    ['PASSWORD="a b secretword"', 'secretword'],
    ['run --password hunter2value now', 'hunter2value'],
    ['Authorization: Bearer abcDEF123tokenvalue', 'abcDEF123tokenvalue'],
    ['fetch https://user:pw0rdvalue@host.example/x', 'pw0rdvalue'],
    ['token ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
    ['key sk-abcdefghijklmnopqrstuvwxyz012345', 'sk-abcdefghijklmnopqrstuvwxyz012345'],
    ['aws AKIAIOSFODNN7EXAMPLE', 'AKIAIOSFODNN7EXAMPLE'],
    ['jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'eyJhbGciOiJIUzI1NiJ9'],
    ['-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'],
  ];
  it.each(secrets)('redacts %s', (input, secret) => {
    expect(redactSecrets(input)).not.toContain(secret);
  });

  it('keeps a reviewer verdict line about secrets readable (found in the first real dual review)', () => {
    for (const line of ['secrets: OK', 'secrets: ISSUE the .env is committed', 'secrets: ok', '- secrets: OK']) {
      expect(redactSecrets(line)).toBe(line);
    }
    // ...while a real value after a secret-looking name is still hidden
    expect(redactSecrets('secrets: hunter2value')).not.toContain('hunter2value');
    expect(redactSecrets('password: OKAY-this-is-real')).not.toContain('OKAY-this-is-real');
  });

  it('keeps ordinary output readable', () => {
    expect(redactSecrets('PASS src/a.test.ts (12 tests) 1.2s')).toBe('PASS src/a.test.ts (12 tests) 1.2s');
  });
});
