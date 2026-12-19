import { describe, expect, it } from 'vitest';
import { nextRunAfter, validateSchedule } from './routine-schedule';

const at = (y: number, mo: number, d: number, h: number, mi: number): number =>
  new Date(y, mo, d, h, mi).getTime();

// 2026-12-18 is a Friday.
const FRI_9 = at(2026, 11, 18, 9, 0);

describe('nextRunAfter', () => {
  it('daily: time already passed today -> tomorrow', () => {
    expect(nextRunAfter({ kind: 'daily', time: '08:30' }, FRI_9)).toBe(at(2026, 11, 19, 8, 30));
  });

  it('daily: time still ahead today -> today', () => {
    expect(nextRunAfter({ kind: 'daily', time: '10:00' }, FRI_9)).toBe(at(2026, 11, 18, 10, 0));
  });

  it('daily: strictly after, never equal to `after`', () => {
    expect(nextRunAfter({ kind: 'daily', time: '09:00' }, FRI_9)).toBe(at(2026, 11, 19, 9, 0));
  });

  it('weekly: next listed weekday', () => {
    expect(nextRunAfter({ kind: 'weekly', days: [1, 3], time: '07:00' }, FRI_9)).toBe(
      at(2026, 11, 21, 7, 0), // Monday
    );
  });

  it('interval: after + N hours', () => {
    expect(nextRunAfter({ kind: 'interval', everyHours: 6 }, FRI_9)).toBe(FRI_9 + 6 * 3600_000);
  });

  it('cron: every 15 minutes', () => {
    expect(nextRunAfter({ kind: 'cron', expr: '*/15 * * * *' }, at(2026, 11, 18, 9, 7))).toBe(
      at(2026, 11, 18, 9, 15),
    );
  });

  it('cron: weekdays 09:00 from Friday 10:00 -> Monday 09:00', () => {
    expect(nextRunAfter({ kind: 'cron', expr: '0 9 * * 1-5' }, at(2026, 11, 18, 10, 0))).toBe(
      at(2026, 11, 21, 9, 0),
    );
  });

  it('once: future -> that instant; past -> null', () => {
    expect(nextRunAfter({ kind: 'once', at: FRI_9 + 1000 }, FRI_9)).toBe(FRI_9 + 1000);
    expect(nextRunAfter({ kind: 'once', at: FRI_9 - 1000 }, FRI_9)).toBeNull();
  });
});

describe('validateSchedule', () => {
  it('accepts valid schedules', () => {
    expect(validateSchedule({ kind: 'daily', time: '08:30' })).toEqual({ ok: true });
    expect(validateSchedule({ kind: 'weekly', days: [0, 6], time: '23:59' })).toEqual({ ok: true });
    expect(validateSchedule({ kind: 'interval', everyHours: 1 })).toEqual({ ok: true });
    expect(validateSchedule({ kind: 'cron', expr: '0 9 * * 1-5' })).toEqual({ ok: true });
  });

  it.each([
    [{ kind: 'daily', time: '25:00' }],
    [{ kind: 'daily', time: '9:00' }],
    [{ kind: 'weekly', days: [], time: '07:00' }],
    [{ kind: 'weekly', days: [7], time: '07:00' }],
    [{ kind: 'interval', everyHours: 0 }],
    [{ kind: 'interval', everyHours: 1.5 }],
    [{ kind: 'cron', expr: '* * * *' }],
    [{ kind: 'cron', expr: '61 * * * *' }],
  ] as const)('rejects %j', (schedule) => {
    const r = validateSchedule(schedule as never);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
  });
});
