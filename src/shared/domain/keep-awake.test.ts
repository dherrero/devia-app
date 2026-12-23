import { describe, it, expect } from 'vitest';
import { isScheduledRoutine, keepAwakeWarning, resolveKeepAwake } from './keep-awake';

describe('resolveKeepAwake', () => {
  it('follows Telegram and scheduled work while the switch was never touched', () => {
    expect(resolveKeepAwake(undefined, false, false)).toBe(false);
    expect(resolveKeepAwake(undefined, true, false)).toBe(true);
    expect(resolveKeepAwake(undefined, false, true)).toBe(true);
  });

  it('lets the explicit choice win', () => {
    expect(resolveKeepAwake(false, true, true)).toBe(false);
    expect(resolveKeepAwake(true, false, false)).toBe(true);
  });
});

describe('isScheduledRoutine', () => {
  it('needs the routine enabled and with a next run', () => {
    expect(isScheduledRoutine({ enabled: true, nextRunAt: 10 })).toBe(true);
    expect(isScheduledRoutine({ enabled: false, nextRunAt: 10 })).toBe(false);
    expect(isScheduledRoutine({ enabled: true, nextRunAt: null })).toBe(false);
  });
});

describe('keepAwakeWarning', () => {
  const off = (scheduledRoutines: boolean, telegram: boolean) => ({ enabled: false, scheduledRoutines, telegram });

  it('says what stops working once the switch is off', () => {
    expect(keepAwakeWarning(off(true, true))).toBe('routines_remote');
    expect(keepAwakeWarning(off(true, false))).toBe('routines');
    expect(keepAwakeWarning(off(false, true))).toBe('remote');
    expect(keepAwakeWarning(off(false, false))).toBeNull();
  });

  it('says nothing while on', () => {
    expect(keepAwakeWarning({ enabled: true, scheduledRoutines: true, telegram: true })).toBeNull();
  });
});
