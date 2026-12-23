import { describe, expect, it, vi } from 'vitest';
import { buildSessionsFeature } from './index';
import { IPC } from '../../../shared/contracts/ipc-channels';

async function ready(deleted: number) {
  const send = vi.fn();
  const execute = vi.fn(async () => ({ deleted }));
  const feature = buildSessionsFeature({
    registry: {} as never,
    sessions: {} as never,
    state: {} as never,
    prune: { execute },
  });
  await feature.onReady?.({ send } as never);
  return { send, execute };
}

describe('sessions feature cleanup (S-104)', () => {
  it('tells the renderer how many sessions were removed', async () => {
    const { send, execute } = await ready(3);
    expect(execute).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(IPC.sessionsPruned, { deleted: 3 });
  });

  it('stays quiet when nothing was removed', async () => {
    const { send } = await ready(0);
    expect(send).not.toHaveBeenCalled();
  });
});
