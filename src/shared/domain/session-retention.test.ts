import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SESSION_RETENTION,
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  retentionDays,
} from './session-retention';

describe('retentionDays', () => {
  it('defaults to 30 days, enabled', () => {
    expect(DEFAULT_SESSION_RETENTION).toEqual({ enabled: true, days: 30 });
    expect([MIN_RETENTION_DAYS, MAX_RETENTION_DAYS]).toEqual([1, 3650]);
    expect(retentionDays(undefined)).toBe(30);
  });

  it('returns the configured days', () => {
    expect(retentionDays({ enabled: true, days: 7 })).toBe(7);
  });

  it('returns null when disabled', () => {
    expect(retentionDays({ enabled: false, days: 30 })).toBeNull();
  });

  it.each([0, -1, 2.5, '30', 5000, undefined])('never deletes with days = %j', (days) => {
    expect(retentionDays({ enabled: true, days })).toBeNull();
  });

  it.each([null, 'x', 30, [], {}])('never deletes with a malformed setting %j', (raw) => {
    expect(retentionDays(raw)).toBeNull();
  });
});
