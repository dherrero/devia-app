import { describe, it, expect, vi } from 'vitest';
import { registerKeepAwakeIpc } from './keep-awake.ipc';

function setup() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const service = {
    status: vi.fn(() => ({ enabled: true, scheduledRoutines: false, telegram: false })),
    setEnabled: vi.fn((on: boolean) => ({ enabled: on, scheduledRoutines: false, telegram: false })),
  };
  registerKeepAwakeIpc(
    { ipc: { handle: (c: string, fn: (...args: unknown[]) => unknown) => { handlers.set(c, fn); } } } as never,
    service,
  );
  return { service, invoke: (c: string, ...args: unknown[]) => handlers.get(c)!({}, ...args) };
}

describe('keep-awake IPC', () => {
  it('reads and writes the switch', () => {
    const { invoke, service } = setup();
    expect(invoke('keepAwake:get')).toMatchObject({ enabled: true });
    expect(invoke('keepAwake:set', false)).toMatchObject({ enabled: false });
    expect(service.setEnabled).toHaveBeenCalledWith(false);
  });

  it('ignores a value that is not a boolean', () => {
    const { invoke, service } = setup();
    expect(invoke('keepAwake:set', 'no')).toMatchObject({ enabled: true });
    expect(service.setEnabled).not.toHaveBeenCalled();
  });
});
