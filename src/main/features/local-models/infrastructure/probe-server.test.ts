import { describe, expect, it, vi } from 'vitest';
import { probeLoadedContext, probeLoadedContexts, probeLocalServer } from './probe-server';

const reply = (body: string, status = 200) => vi.fn(async () => new Response(body, { status }));
const list = (...ids: unknown[]) => JSON.stringify({ data: ids.map((id) => ({ id })) });

describe('probeLocalServer', () => {
  it('lists models from <base>/v1/models, sending the token only when there is one', async () => {
    const fetchImpl = reply(list('qwen/q3', 'text-embedding-nomic', 'bad id', 7, 'x\ny'));
    expect(await probeLocalServer('http://h:1/v1/', undefined, 3000, fetchImpl)).toEqual({ ok: true, models: ['qwen/q3'] });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://h:1/v1/models');
    expect(init.redirect).toBe('error');
    expect(init.headers).toEqual({});

    await probeLocalServer('http://h:1', 'tok', 3000, fetchImpl);
    expect((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].headers).toEqual({ authorization: 'Bearer tok' });
  });

  it('never fetches an invalid URL', async () => {
    const fetchImpl = reply('');
    expect(await probeLocalServer('file:///x', undefined, 3000, fetchImpl)).toEqual({ ok: false, reason: 'invalid_url' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    [reply('', 401), 'unauthorized'],
    [reply('', 403), 'unauthorized'],
    [reply('', 500), 'bad_response'],
    [reply('<html>'), 'bad_response'],
    [reply('{"data":{}}'), 'bad_response'],
    [reply(`{"data":[],"pad":"${'x'.repeat(2_000_000)}"}`), 'bad_response'],
    [vi.fn(async () => { throw new TypeError('fetch failed'); }), 'unreachable'],
  ])('maps a failure to %#: %s', async (fetchImpl, reason) => {
    expect(await probeLocalServer('http://h', 'secret', 3000, fetchImpl)).toEqual({ ok: false, reason });
  });

  it('gives up after the timeout', async () => {
    const fetchImpl = vi.fn(
      (_u: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted')))),
    );
    expect(await probeLocalServer('http://h', undefined, 20, fetchImpl)).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('caps the list at 200', async () => {
    const res = await probeLocalServer('http://h', undefined, 3000, reply(list(...Array.from({ length: 500 }, (_, i) => `m${i}`))));
    expect(res.ok && res.models.length).toBe(200);
  });
});

describe('probeLoadedContext', () => {
  const instance = (context_length: unknown) => ({ id: 'i', config: { context_length } });
  const native = (...models: [string, unknown[]][]) =>
    JSON.stringify({ models: models.map(([key, loaded_instances]) => ({ key, loaded_instances })) });
  const loaded = native(['qwen', [instance(16384)]]);

  it('reads the context of the loaded instance from <base>/api/v1/models', async () => {
    const fetchImpl = reply(loaded);
    expect(await probeLoadedContext('http://h:1/v1/', 'qwen', undefined, 3000, fetchImpl)).toBe(16384);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://h:1/api/v1/models');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.headers).toEqual({});
  });

  it('sends the token only as a header and never logs it', async () => {
    const spies = (['log', 'warn', 'error', 'info', 'debug'] as const).map((m) => vi.spyOn(console, m));
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => {
      throw new Error('boom secret');
    });
    expect(await probeLoadedContext('http://h', 'qwen', 'secret', 3000, fetchImpl)).toBeNull();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).not.toContain('secret');
    expect(init.headers).toEqual({ authorization: 'Bearer secret' });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    spies.forEach((s) => s.mockRestore());
  });

  it('takes the smallest of several instances', async () => {
    const body = native(['qwen', [instance(32768), instance(8192), instance('x')]]);
    expect(await probeLoadedContext('http://h', 'qwen', undefined, 3000, reply(body))).toBe(8192);
  });

  it.each([
    ['not loaded', reply(native(['qwen', []]))],
    ['unknown model', reply(native(['other', [instance(4096)]]))],
    ['a non-numeric context', reply(native(['qwen', [instance('4096'), instance(0), {}]]))],
    ['404 (not LM Studio)', reply(loaded, 404)],
    ['not JSON', reply('<html>')],
    ['another shape', reply('{"data":[]}')],
    ['over 1 MB', reply(`{"pad":"${'x'.repeat(2_000_000)}",${loaded.slice(1)}`)],
    ['a redirect', vi.fn(async (): Promise<Response> => { throw new TypeError('unexpected redirect'); })],
  ])('is null with %s', async (_name, fetchImpl) => {
    expect(await probeLoadedContext('http://h', 'qwen', undefined, 3000, fetchImpl)).toBeNull();
  });

  it('is null after the timeout', async () => {
    const fetchImpl = vi.fn(
      (_u: unknown, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted')))),
    );
    expect(await probeLoadedContext('http://h', 'qwen', undefined, 20, fetchImpl)).toBeNull();
  });

  it('never fetches an invalid URL', async () => {
    const fetchImpl = reply(loaded);
    expect(await probeLoadedContext('file:///x', 'qwen', undefined, 3000, fetchImpl)).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('lists every loaded model, leaving out unsafe ids', async () => {
    const body = native(['a', [instance(1000)]], ['b', []], ['bad id', [instance(5)]], ['c/d', [instance(2000)]]);
    expect(await probeLoadedContexts('http://h', undefined, 3000, reply(body))).toEqual({ a: 1000, 'c/d': 2000 });
  });
});
