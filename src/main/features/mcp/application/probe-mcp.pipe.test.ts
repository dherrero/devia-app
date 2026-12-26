import { EventEmitter } from 'node:events';
import { describe, it, expect, vi } from 'vitest';
import { ProbeMcpUseCase } from './probe-mcp.use-case';
import type { McpServerConfig } from '../../../../shared/domain/mcp';

const child = vi.hoisted(() => ({ current: null as null | Record<string, unknown> }));
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: () => child.current,
}));

describe('ProbeMcpUseCase — server gone before the request lands', () => {
  it('reports the exit instead of leaving the broken pipe uncaught', async () => {
    const stdin = Object.assign(new EventEmitter(), { write: () => true, end: () => undefined });
    const fake = Object.assign(new EventEmitter(), {
      stdin,
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: () => true,
    });
    child.current = fake as unknown as Record<string, unknown>;

    const probe = new ProbeMcpUseCase().execute(
      { id: 's', name: 's', command: 'gone', args: [], enabled: true } as McpServerConfig,
    );
    expect(() => stdin.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))).not.toThrow();
    fake.emit('exit', 0);

    await expect(probe).resolves.toMatchObject({ ok: false, error: 'Server exited (code=0) before responding' });
  });
});
