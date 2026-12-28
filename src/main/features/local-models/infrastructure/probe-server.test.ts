import { describe, expect, it, vi } from 'vitest';
import { probeLocalServer } from './probe-server';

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
