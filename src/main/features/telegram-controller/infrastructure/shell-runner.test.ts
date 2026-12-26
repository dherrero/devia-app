import { describe, expect, it } from 'vitest';
import { buildRemoteShellEnv, createShellRunner } from './shell-runner';

describe('buildRemoteShellEnv', () => {
  it('keeps only shell bootstrap variables and drops secrets', () => {
    const env = buildRemoteShellEnv({
      PATH: '/usr/bin',
      HOME: '/home/devia',
      API_KEY: 'secret',
      GITHUB_TOKEN: 'gh_secret',
      INTERNAL_JWT_PRIVATE_KEY: 'private',
    });

    expect(env['PATH']).toBe('/usr/bin');
    expect(env['HOME']).toBe('/home/devia');
    expect(env['API_KEY']).toBeUndefined();
    expect(env['GITHUB_TOKEN']).toBeUndefined();
    expect(env['INTERNAL_JWT_PRIVATE_KEY']).toBeUndefined();
  });
});

describe.skipIf(process.platform === 'win32')('createShellRunner — background children (S-108 Z4-5)', () => {
  it('answers although the command left something running', async () => {
    const runner = createShellRunner({ get: () => ({ workspaceRoot: '/tmp' }) } as never);

    const result = await runner.run('.', 'sleep 8 & echo started');

    expect(result.output).toContain('started');
    expect(result.code).toBe(0);
  }, 5_000);
});
