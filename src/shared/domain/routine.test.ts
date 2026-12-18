import { describe, expect, it } from 'vitest';
import { parseRoutineRunKey, routineRunKey } from './routine';

describe('routine run keys', () => {
  it('round-trips', () => {
    expect(parseRoutineRunKey(routineRunKey('r-1', 'run-2'))).toEqual({ routineId: 'r-1', runId: 'run-2' });
  });

  it.each(['proj/a', 'devia-worker:p:T-1:1', 'routine:only-one', 'routine:a:b:c', ''])('rejects %j', (key) => {
    expect(parseRoutineRunKey(key)).toBeNull();
  });
});
