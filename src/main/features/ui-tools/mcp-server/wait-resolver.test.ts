import { describe, expect, it } from 'vitest';

import { makeWaitResolver } from './wait-resolver';

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const resolve = makeWaitResolver(() => NOW);

describe('makeWaitResolver (S-59)', () => {
  it('ignores every other tool', async () => {
    expect(await resolve('todo', { seconds: 5 })).toBeNull();
  });

  it('passes seconds through, clamped', async () => {
    expect(await resolve('wait', { seconds: 90 })).toEqual({ passThrough: { seconds: 90 } });
    expect(await resolve('wait', { seconds: 999_999 })).toEqual({ passThrough: { seconds: 7200 } });
  });

  it('turns `until` into seconds from the server clock', async () => {
    expect(await resolve('wait', { until: new Date(NOW + 60_000).toISOString() })).toEqual({ passThrough: { seconds: 60 } });
    expect(await resolve('wait', { until: new Date(NOW - 5_000).toISOString() })).toEqual({ passThrough: { seconds: 0 } });
  });

  it.each([{}, null, { seconds: -1 }, { until: '18:00' }, { seconds: 'x' }])('refuses %j with a readable error', async (args) => {
    const result = await resolve('wait', args);
    expect(result).toMatchObject({ isError: true });
    expect((result as { text: string }).text).toContain('seconds');
  });
});
