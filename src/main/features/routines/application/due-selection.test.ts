import { describe, expect, it } from 'vitest';
import { CATCHUP_GRACE_MS, type Routine } from '../../../../shared/domain/routine';
import { selectDue } from './due-selection';

const NOW = 1_800_000_000_000;

const routine = (over: Partial<Routine> = {}): Routine => ({
  id: 'a',
  name: 'a',
  project: '/p',
  schedule: { kind: 'daily', time: '08:00' },
  action: { kind: 'prompt', text: 'x' },
  enabled: true,
  createdAt: 0,
  nextRunAt: NOW - 1000,
  ...over,
});

describe('selectDue', () => {
  it('a due routine runs on a normal tick', () => {
    expect(selectDue([routine()], NOW, new Set(), { startup: false })).toEqual([
      { routineId: 'a', action: 'run' },
    ]);
  });

  it('at startup several missed days yield ONE catchup', () => {
    const missed = routine({ nextRunAt: NOW - 3 * 24 * 3600_000 + CATCHUP_GRACE_MS - 1 });
    // The stored nextRunAt is a single instant: one decision, not one per missed day.
    expect(selectDue([missed], NOW, new Set(), { startup: true })).toHaveLength(1);
  });

  it('within the grace at startup -> catchup', () => {
    const r = routine({ nextRunAt: NOW - 3600_000 });
    expect(selectDue([r], NOW, new Set(), { startup: true })).toEqual([
      { routineId: 'a', action: 'catchup' },
    ]);
  });

  it('beyond the grace -> skip-late', () => {
    const r = routine({ nextRunAt: NOW - CATCHUP_GRACE_MS - 1 });
    expect(selectDue([r], NOW, new Set(), { startup: true })[0]?.action).toBe('skip-late');
  });

  it('busy -> skip-busy', () => {
    expect(selectDue([routine()], NOW, new Set(['a']), { startup: false })[0]?.action).toBe('skip-busy');
  });

  it('disabled, future or without next run -> nothing', () => {
    expect(selectDue([routine({ enabled: false })], NOW, new Set(), { startup: false })).toEqual([]);
    expect(selectDue([routine({ nextRunAt: NOW + 1 })], NOW, new Set(), { startup: false })).toEqual([]);
    expect(selectDue([routine({ nextRunAt: null })], NOW, new Set(), { startup: false })).toEqual([]);
  });
});
