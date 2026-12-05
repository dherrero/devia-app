import { DEFAULT_GUARD_SETTINGS } from '../../../../../../../shared/domain/guards';
import { describe, expect, it } from 'vitest';
import type { DetectedAgentView } from '../../../../../../types/devia';
import { agentTestVerdict, filterVisibleAgents, getNextAgentPanelState, patchCheckpoint, patchCrossAgent, patchGuards } from './settings-execution-section.utils';
import { DEFAULT_CROSS_AGENT_CONFIG } from '../../../../../../../shared/domain/cross-agent-config';

function agent(overrides: Partial<DetectedAgentView> & Pick<DetectedAgentView, 'id' | 'name'>): DetectedAgentView {
  const { id, name, ...rest } = overrides;
  return {
    id,
    name,
    bin: rest.bin ?? id,
    streamFormat: 'plain',
    models: [],
    available: rest.available ?? true,
    providerType: rest.providerType ?? 'cli',
    applicability: rest.applicability ?? 'direct',
    selectable: rest.selectable ?? true,
    ...rest,
  };
}

describe('filterVisibleAgents', () => {
  const agents = [
    agent({ id: 'claude', name: 'Claude Code', providerType: 'cli', bin: 'claude' }),
    agent({ id: 'codex', name: 'Codex CLI', providerType: 'cli', bin: 'codex' }),
    agent({ id: 'cursor', name: 'Cursor Agent', providerType: 'api', bin: 'cursor-agent' }),
  ];

  it('filters by name and provider metadata', () => {
    expect(filterVisibleAgents(agents, 'claude', 'api').map((a) => a.id)).toEqual([
      'claude',
      'cursor',
    ]);
    expect(filterVisibleAgents(agents, 'claude', 'codex').map((a) => a.id)).toEqual([
      'claude',
      'codex',
    ]);
  });

  it('keeps the selected agent visible when it does not match the query', () => {
    expect(filterVisibleAgents(agents, 'codex', 'cursor').map((a) => a.id)).toEqual([
      'codex',
      'cursor',
    ]);
  });

  it('returns every agent when the query is blank', () => {
    expect(filterVisibleAgents(agents, 'claude', '  ').map((a) => a.id)).toEqual([
      'claude',
      'codex',
      'cursor',
    ]);
  });

  describe('installed first', () => {
    const mixed = [
      agent({ id: 'a', name: 'A', available: false }),
      agent({ id: 'b', name: 'B', available: true }),
      agent({ id: 'c', name: 'C', available: false }),
      agent({ id: 'd', name: 'D', available: true }),
    ];

    it('lists installed agents before missing ones, keeping order within each group', () => {
      expect(filterVisibleAgents(mixed, 'b', '').map((a) => a.id)).toEqual(['b', 'd', 'a', 'c']);
    });

    it('applies the same order while searching', () => {
      expect(filterVisibleAgents(mixed, 'a', 'd').map((a) => a.id)).toEqual(['d', 'a']);
    });

    it('does not mutate the input array', () => {
      const copy = [...mixed];
      filterVisibleAgents(mixed, 'b', '');
      expect(mixed).toEqual(copy);
    });
  });
});

describe('getNextAgentPanelState', () => {
  it('collapses the selected agent when its panel is already open', () => {
    expect(getNextAgentPanelState('claude', 'claude', 'claude')).toEqual({
      expandedAgentId: null,
      resetEnv: false,
      emitSelection: false,
    });
  });

  it('reopens the selected agent with environment fields folded', () => {
    expect(getNextAgentPanelState('claude', null, 'claude')).toEqual({
      expandedAgentId: 'claude',
      resetEnv: true,
      emitSelection: false,
    });
  });

  it('opens a different agent and emits selection change', () => {
    expect(getNextAgentPanelState('claude', 'claude', 'codex')).toEqual({
      expandedAgentId: 'codex',
      resetEnv: true,
      emitSelection: true,
    });
  });
});

describe('patchCrossAgent (S-56)', () => {
  const base = { ...DEFAULT_CROSS_AGENT_CONFIG };

  it('toggles enabled without touching the limits', () => {
    expect(patchCrossAgent(base, { enabled: true })).toEqual({ ...base, enabled: true });
  });

  it('accepts a number typed as a string', () => {
    expect(patchCrossAgent(base, { maxConcurrent: '5' }).maxConcurrent).toBe(5);
  });

  it('keeps the current value when the input is not a positive number', () => {
    const current = { ...base, maxPerTurn: 6 };
    expect(patchCrossAgent(current, { maxPerTurn: '' }).maxPerTurn).toBe(6);
    expect(patchCrossAgent(current, { maxPerTurn: 'abc' }).maxPerTurn).toBe(6);
    expect(patchCrossAgent(current, { maxPerTurn: '0' }).maxPerTurn).toBe(6);
  });

  it('caps the concurrency at the global maximum', () => {
    expect(patchCrossAgent(base, { maxConcurrent: '99' }).maxConcurrent).toBe(8);
  });
});

describe('agentTestVerdict (T-690)', () => {
  it('only calls an agent ready when the binary runs AND the sign-in is confirmed', () => {
    expect(agentTestVerdict({ available: true, authStatus: 'ok' })).toBe('ready');
  });
  it('does not show a green check for a binary that has no session', () => {
    expect(agentTestVerdict({ available: true, authStatus: 'missing' })).toBe('no_auth');
  });
  it('says the sign-in is unverified when the agent cannot tell', () => {
    expect(agentTestVerdict({ available: true, authStatus: 'unknown' })).toBe('unverified');
    expect(agentTestVerdict({ available: true })).toBe('unverified');
  });
  it('is unavailable when the binary is not usable', () => {
    expect(agentTestVerdict({ available: false, authStatus: 'ok' })).toBe('unavailable');
  });
});

describe('patchCheckpoint (S-70)', () => {
  const base = { enabled: true, thresholdPercent: 50 };

  it('flips the switch and keeps the threshold', () => {
    expect(patchCheckpoint(base, { enabled: false })).toEqual({ enabled: false, thresholdPercent: 50 });
  });

  it('sets the threshold, rounding and clamping it to 10..95', () => {
    expect(patchCheckpoint(base, { thresholdPercent: 70 }).thresholdPercent).toBe(70);
    expect(patchCheckpoint(base, { thresholdPercent: 5 }).thresholdPercent).toBe(10);
    expect(patchCheckpoint(base, { thresholdPercent: 150 }).thresholdPercent).toBe(95);
    expect(patchCheckpoint(base, { thresholdPercent: 61.4 }).thresholdPercent).toBe(61);
  });

  it('ignores a value that is not a number, keeping the current one (a half-typed field must not reset to the default)', () => {
    expect(patchCheckpoint({ enabled: true, thresholdPercent: 70 }, { thresholdPercent: Number.NaN }).thresholdPercent).toBe(70);
    expect(patchCheckpoint({ enabled: true, thresholdPercent: 70 }, { thresholdPercent: '' as never }).thresholdPercent).toBe(70);
  });
});

describe('patchGuards (S-71)', () => {
  const base = DEFAULT_GUARD_SETTINGS;

  it('flips the master switch and keeps the rules', () => {
    const next = patchGuards(base, { enabled: false });
    expect(next.enabled).toBe(false);
    expect(next.rules).toEqual(base.rules);
  });

  it('changes one rule at a time', () => {
    const next = patchGuards(base, { rule: { id: 'force-push', action: 'stop' } });
    expect(next.rules['force-push']).toEqual({ enabled: true, action: 'stop' });
    expect(next.rules['hard-reset']).toEqual(base.rules['hard-reset']);
    expect(patchGuards(next, { rule: { id: 'force-push', enabled: false } }).rules['force-push']).toEqual({ enabled: false, action: 'stop' });
  });

  it('turns on the opt-in rule', () => {
    expect(patchGuards(base, { rule: { id: 'edit-without-read', enabled: true } }).rules['edit-without-read']).toEqual({ enabled: true, action: 'warn' });
  });

  it('ignores an unknown rule id or an action it does not know', () => {
    expect(patchGuards(base, { rule: { id: 'ghost', enabled: true } })).toEqual(base);
    expect(patchGuards(base, { rule: { id: 'force-push', action: 'explode' as never } })).toEqual(base);
  });
});
