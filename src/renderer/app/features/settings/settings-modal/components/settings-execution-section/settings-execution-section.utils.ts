import type { DetectedAgentView } from '../../../../../../types/devia';
import { normalizeCrossAgentConfig, type CrossAgentConfig } from '../../../../../../../shared/domain/cross-agent-config';
import { normalizeCheckpointSettings, type CheckpointSettings } from '../../../../../../../shared/domain/checkpoint';
import { normalizeGuardSettings, type GuardAction, type GuardSettings } from '../../../../../../../shared/domain/guards';

export interface AgentPanelState {
  expandedAgentId: string | null;
  resetEnv: boolean;
  emitSelection: boolean;
}

export function filterVisibleAgents(
  agents: DetectedAgentView[],
  selectedAgentId: string,
  rawQuery: string,
): DetectedAgentView[] {
  const query = rawQuery.trim().toLowerCase();
  const visible = query
    ? agents.filter((agent) => agent.id === selectedAgentId || matchesAgentQuery(agent, query))
    : agents;
  return installedFirst(visible);
}

/** Installed agents first, then the missing ones; `Array.sort` is stable so the
 *  original order is kept inside each group. Returns a new array. */
function installedFirst(agents: DetectedAgentView[]): DetectedAgentView[] {
  return [...agents].sort((a, b) => Number(!!b.available) - Number(!!a.available));
}

export function getNextAgentPanelState(
  selectedAgentId: string,
  expandedAgentId: string | null,
  clickedAgentId: string,
): AgentPanelState {
  if (clickedAgentId !== selectedAgentId) {
    return { expandedAgentId: clickedAgentId, resetEnv: true, emitSelection: true };
  }

  const nextExpandedAgentId = expandedAgentId === clickedAgentId ? null : clickedAgentId;
  return {
    expandedAgentId: nextExpandedAgentId,
    resetEnv: nextExpandedAgentId !== null,
    emitSelection: false,
  };
}

function matchesAgentQuery(agent: DetectedAgentView, query: string): boolean {
  return [
    agent.name,
    agent.id,
    agent.providerType,
    agent.bin,
    agent.resolvedBin,
    agent.path,
    agent.version ?? '',
  ].some((value) => value?.toLowerCase().includes(query));
}

type CrossAgentNumericKey = 'maxConcurrent' | 'maxPerTurn' | 'defaultTimeoutSec';
export type CrossAgentPatch = { enabled?: boolean } & Partial<Record<CrossAgentNumericKey, unknown>>;

/**
 * Apply one edit of the cross-agent block. A number box can hand back a string
 * or an empty value mid-typing: anything that is not a positive number keeps the
 * current value instead of resetting the field to its default.
 */
export function patchCrossAgent(current: CrossAgentConfig, patch: CrossAgentPatch): CrossAgentConfig {
  const next: Record<string, unknown> = { ...current };
  if (typeof patch.enabled === 'boolean') next['enabled'] = patch.enabled;
  for (const key of ['maxConcurrent', 'maxPerTurn', 'defaultTimeoutSec'] as const) {
    if (!(key in patch)) continue;
    const n = Number(patch[key]);
    if (Number.isFinite(n) && Math.floor(n) >= 1) next[key] = n;
  }
  return normalizeCrossAgentConfig(next);
}

export interface CheckpointPatch {
  enabled?: boolean;
  thresholdPercent?: number | string;
}

/**
 * Apply one edit of the checkpoint block (S-70). A value that is not a number (a
 * half-typed field) keeps the current one instead of resetting to the default;
 * a number is rounded and clamped by the shared normalizer.
 */
export function patchCheckpoint(current: CheckpointSettings, patch: CheckpointPatch): CheckpointSettings {
  const next: Record<string, unknown> = { ...current };
  if (typeof patch.enabled === 'boolean') next['enabled'] = patch.enabled;
  if ('thresholdPercent' in patch) {
    const raw = patch.thresholdPercent;
    const n = typeof raw === 'string' && raw.trim() === '' ? Number.NaN : Number(raw);
    if (Number.isFinite(n)) next['thresholdPercent'] = n;
  }
  return normalizeCheckpointSettings(next);
}

export interface GuardsPatch {
  enabled?: boolean;
  rule?: { id: string; enabled?: boolean; action?: GuardAction };
}

/**
 * Apply one edit of the guards block (S-71): the master switch or one rule.
 * An unknown rule id or an action that is not warn|stop is ignored.
 */
export function patchGuards(current: GuardSettings, patch: GuardsPatch): GuardSettings {
  const next: GuardSettings = { enabled: current.enabled, rules: { ...current.rules } };
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  const r = patch.rule;
  const existing = r ? next.rules[r.id] : undefined;
  if (r && existing) {
    next.rules[r.id] = {
      enabled: typeof r.enabled === 'boolean' ? r.enabled : existing.enabled,
      action: r.action === 'warn' || r.action === 'stop' ? r.action : existing.action,
    };
  }
  return normalizeGuardSettings(next);
}

/** What the "Test" button found: the binary runs (`--version`) is NOT the same as "ready to use" (T-690). */
export type AgentTestVerdict = 'ready' | 'no_auth' | 'unverified' | 'unavailable';

export function agentTestVerdict(r: Pick<DetectedAgentView, 'available' | 'authStatus'>): AgentTestVerdict {
  if (!r.available) return 'unavailable';
  if (r.authStatus === 'ok') return 'ready';
  if (r.authStatus === 'missing') return 'no_auth';
  return 'unverified';
}
