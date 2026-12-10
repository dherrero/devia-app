import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { ClaudeLoginPort } from '../../../shared/ports/claude-login.port';
import type { FeatureContext } from '../../../shared/feature';
import { buildClaudeLoginFeature } from '../index';

function setup() {
  const service: ClaudeLoginPort = {
    start: vi.fn(async () => ({ ok: true as const, url: 'https://claude.com/cai/oauth/authorize?x=1' })),
    submitCode: vi.fn(async () => ({ ok: true as const, email: 'a@b.c' })),
    cancel: vi.fn(),
  };
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const ctx = {
    ipc: { handle: (ch: string, fn: (...a: unknown[]) => unknown) => handlers.set(ch, fn) },
    send: vi.fn(),
    getMainWindow: () => null,
  } as unknown as FeatureContext;
  const feature = buildClaudeLoginFeature(service);
  feature.register(ctx);
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
  return { service, feature, call };
}

describe('claude-login IPC', () => {
  it('start returns the service result', async () => {
    const { call } = setup();
    await expect(call(IPC.claudeLoginStart)).resolves.toEqual({ ok: true, url: 'https://claude.com/cai/oauth/authorize?x=1' });
  });

  it('submit hands the code to the service unchanged', async () => {
    const { call, service } = setup();
    await expect(call(IPC.claudeLoginSubmit, ' abc#def ')).resolves.toEqual({ ok: true, email: 'a@b.c' });
    expect(service.submitCode).toHaveBeenCalledWith(' abc#def ');
  });

  it.each([[undefined], [42], [null], [{}], [''], ['   '], ['x'.repeat(513)]])(
    'submit rejects %j without calling the service (the renderer is untrusted input)',
    async (bad) => {
      const { call, service } = setup();
      await expect(call(IPC.claudeLoginSubmit, bad)).resolves.toEqual({ ok: false, error: 'rejected' });
      expect(service.submitCode).not.toHaveBeenCalled();
    },
  );

  it('cancel calls the service', async () => {
    const { call, service } = setup();
    await call(IPC.claudeLoginCancel);
    expect(service.cancel).toHaveBeenCalledOnce();
  });

  it('a login in progress is cancelled when the app quits, so no claude process outlives it', () => {
    const { feature, service } = setup();
    feature.onBeforeQuit?.();
    expect(service.cancel).toHaveBeenCalledOnce();
  });
});
