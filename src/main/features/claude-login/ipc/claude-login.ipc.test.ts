import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { ClaudeLoginPort } from '../../../shared/ports/claude-login.port';
import type { FeatureContext } from '../../../shared/feature';
import { buildClaudeLoginFeature } from '../index';

function setup() {
  const service: ClaudeLoginPort = {
    start: vi.fn(async () => ({ ok: true as const, url: 'https://claude.com/cai/oauth/authorize?x=1', sessionId: 's1' })),
    submitCode: vi.fn(async (_sessionId: string, _code: string) => ({ ok: true as const, email: 'a@b.c' })),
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
    await expect(call(IPC.claudeLoginStart)).resolves.toEqual({ ok: true, url: 'https://claude.com/cai/oauth/authorize?x=1', sessionId: 's1' });
  });

  it('submit hands the session id and the code to the service unchanged', async () => {
    const { call, service } = setup();
    await expect(call(IPC.claudeLoginSubmit, ' abc#def ', 's1')).resolves.toEqual({ ok: true, email: 'a@b.c' });
    expect(service.submitCode).toHaveBeenCalledWith('s1', ' abc#def ');
  });

  it.each([[undefined], [42], [''], [{}]])('submit without a usable session id (%j) answers no_session and does not call the service', async (badId) => {
    const { call, service } = setup();
    await expect(call(IPC.claudeLoginSubmit, 'abc#def', badId)).resolves.toEqual({ ok: false, error: 'no_session' });
    expect(service.submitCode).not.toHaveBeenCalled();
  });

  it.each([[undefined], [42], [null], [{}], [''], ['   '], ['x'.repeat(513)]])(
    'submit rejects %j without calling the service (the renderer is untrusted input)',
    async (bad) => {
      const { call, service } = setup();
      await expect(call(IPC.claudeLoginSubmit, bad, 's1')).resolves.toEqual({ ok: false, error: 'rejected' });
      expect(service.submitCode).not.toHaveBeenCalled();
    },
  );

  it('cancel passes the session id to the service', async () => {
    const { call, service } = setup();
    await call(IPC.claudeLoginCancel, 's1');
    expect(service.cancel).toHaveBeenCalledWith('s1');
  });

  it.each([[undefined], [42], ['']])('cancel with an unusable session id (%j) does nothing, so the renderer cannot cancel another channel\'s login', async (badId) => {
    const { call, service } = setup();
    await call(IPC.claudeLoginCancel, badId);
    expect(service.cancel).not.toHaveBeenCalled();
  });

  it('a login in progress is cancelled when the app quits, so no claude process outlives it', () => {
    const { feature, service } = setup();
    feature.onBeforeQuit?.();
    expect(service.cancel).toHaveBeenCalledOnce();
    expect(service.cancel).toHaveBeenCalledWith();
  });
});
