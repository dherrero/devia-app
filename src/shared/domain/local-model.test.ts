import { describe, expect, it } from 'vitest';
import { localModelId, normalizeBaseUrl, normalizeLocalModelServer, isSafeModelId } from './local-model';

describe('normalizeBaseUrl', () => {
  it('strips the trailing slash and /v1, keeping LAN hosts and path prefixes', () => {
    expect(normalizeBaseUrl(' http://localhost:1234/v1/ ')).toBe('http://localhost:1234');
    expect(normalizeBaseUrl('http://192.168.1.20:1234')).toBe('http://192.168.1.20:1234');
    expect(normalizeBaseUrl('https://box.local/llm/v1')).toBe('https://box.local/llm');
  });

  it.each(['localhost:1234', 'file:///etc/passwd', 'javascript:alert(1)', 'http://u:p@h:1', 'http://h/?a=1', 'http://h/#x', '', 'http://'])(
    'rejects %j',
    (raw) => expect(normalizeBaseUrl(raw)).toBeNull(),
  );
});

describe('localModelId', () => {
  it('returns the server-side id only for local models', () => {
    expect(localModelId('local/qwen/qwen3-coder')).toBe('qwen/qwen3-coder');
    expect(localModelId('anthropic/claude')).toBeNull();
    expect(localModelId(null)).toBeNull();
    expect(localModelId('local/')).toBeNull();
  });
});

describe('normalizeLocalModelServer', () => {
  it('keeps only safe model ids and clamps the context', () => {
    expect(
      normalizeLocalModelServer({
        baseUrl: 'http://h:1/v1',
        token: ' t ',
        contextWindow: 5,
        models: ['a/b:7b@q4', '-rf', 'a b', 'x&calc', 'a/b:7b@q4', 7],
      }),
    ).toEqual({ baseUrl: 'http://h:1', token: 't', contextWindow: 1024, models: ['a/b:7b@q4'] });
  });

  it('defaults the context and returns null without a valid URL', () => {
    expect(normalizeLocalModelServer({ baseUrl: 'http://h', models: [] })?.contextWindow).toBe(32768);
    expect(normalizeLocalModelServer({ baseUrl: 'ftp://h' })).toBeNull();
    expect(normalizeLocalModelServer(null)).toBeNull();
  });
});

describe('isSafeModelId length', () => {
  it('leaves room for the local/ prefix, so a picked model is never dropped as too long', () => {
    expect(isSafeModelId('a'.repeat(194))).toBe(true);
    expect(isSafeModelId('a'.repeat(195))).toBe(false);
  });
});
