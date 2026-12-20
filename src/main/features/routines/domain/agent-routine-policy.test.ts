import { describe, expect, it } from 'vitest';
import type { Routine } from '../../../../shared/domain/routine';
import {
  MAX_AGENT_ROUTINES_PER_PROJECT,
  checkAgentInput,
  checkCanWrite,
  checkOwnership,
  checkQuota,
} from './agent-routine-policy';

const NOW = new Date(2026, 11, 20, 10, 0, 0).getTime();

function routine(over: Partial<Routine> = {}): Routine {
  return {
    id: 'r1',
    name: 'n',
    project: 'p',
    schedule: { kind: 'daily', time: '09:00' },
    action: { kind: 'prompt', text: 'x' },
    enabled: true,
    createdAt: 0,
    nextRunAt: null,
    ...over,
  };
}

describe('agent routine policy', () => {
  it('rejects a routine run key', () => {
    expect(checkCanWrite('routine:abc:def').ok).toBe(false);
  });

  it('allows a normal session key and undefined', () => {
    expect(checkCanWrite('project:session').ok).toBe(true);
    expect(checkCanWrite(undefined).ok).toBe(true);
  });

  it("rejects cron '* * * * *' (gap 60s)", () => {
    expect(checkAgentInput({ schedule: { kind: 'cron', expr: '* * * * *' } }, NOW).ok).toBe(false);
  });

  it('accepts an interval of one hour', () => {
    expect(checkAgentInput({ schedule: { kind: 'interval', everyHours: 1 } }, NOW).ok).toBe(true);
  });

  it('accepts daily 09:00 and a one-off run', () => {
    expect(checkAgentInput({ schedule: { kind: 'daily', time: '09:00' } }, NOW).ok).toBe(true);
    expect(checkAgentInput({ schedule: { kind: 'once', at: NOW + 1000 } }, NOW).ok).toBe(true);
  });

  it('rejects openPr true', () => {
    const r = checkAgentInput({ schedule: { kind: 'daily', time: '09:00' }, openPr: true }, NOW);
    expect(r.ok).toBe(false);
  });

  it('quota: 10 agent routines in the project blocks, 9 allows, user routines and other projects do not count', () => {
    const agent = (i: number, project = 'p'): Routine => routine({ id: `a${i}`, project, createdBy: 'agent' });
    const nine = Array.from({ length: MAX_AGENT_ROUTINES_PER_PROJECT - 1 }, (_, i) => agent(i));
    expect(checkQuota(nine, 'p').ok).toBe(true);
    expect(checkQuota([...nine, agent(99)], 'p').ok).toBe(false);
    expect(checkQuota([...nine, routine({ id: 'u' }), agent(98, 'other')], 'p').ok).toBe(true);
  });

  it('ownership: user routine rejected, agent routine ok, undefined rejected', () => {
    expect(checkOwnership(routine()).ok).toBe(false);
    expect(checkOwnership(routine({ createdBy: 'agent' })).ok).toBe(true);
    expect(checkOwnership(undefined).ok).toBe(false);
  });
});
