import { describe, expect, it, vi } from 'vitest';
import { buildSessionsFeature } from './index';
import { IPC } from '../../../shared/contracts/ipc-channels';

function setup(deleted: number) {
  const send = vi.fn();
  const execute = vi.fn(async () => ({ deleted }));
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const feature = buildSessionsFeature({
    registry: {} as never,
    sessions: {} as never,
    state: {} as never,
    prune: { execute },
  });
  feature.register({
    send,
    ipc: { handle: (channel: string, fn: never) => { handlers.set(channel, fn); } },
  } as never);
  const report = async (ids: unknown) => {
    handlers.get(IPC.sessionsMounted)!({}, ids);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { send, execute, report };
}

describe('sessions feature cleanup (S-104)', () => {
  it('waits for the window to say which sessions are in split panes', () => {
    expect(setup(1).execute).not.toHaveBeenCalled();
  });

  it('cleans up once, sparing the reported panes, and tells the renderer', async () => {
    const { send, execute, report } = setup(3);
    await report(['a']);
    await report(['b']);
    expect(execute).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith(new Set(['a']));
    expect(send).toHaveBeenCalledWith(IPC.sessionsPruned, { deleted: 3 });
  });

  it('stays quiet when nothing was removed', async () => {
    const { send, report } = setup(0);
    await report([]);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([undefined, 'a', [1]])('does not clean up on a malformed report %j', async (ids) => {
    const { execute, report } = setup(1);
    await report(ids);
    expect(execute).not.toHaveBeenCalled();
  });
});
