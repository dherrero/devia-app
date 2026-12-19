import {
  BUILTIN_GUARDS,
  EDIT_WITHOUT_READ,
  evaluateGuards,
  mergeRules,
  newGuardRunState,
  normalizeGuardSettings,
  type GuardAction,
  type GuardHit,
  type GuardRule,
  type GuardRunState,
  type GuardTriggeredEvent,
  type GuardSettings,
} from '../../../../shared/domain/guards';
import type { RunId } from '../../../../shared/domain/agent';
import type { AgentAuditLog } from '../../security/audit-log';
import type { ToolGuard, ToolGuardRun } from '../../../shared/ports';

export type { GuardTriggeredEvent };

export interface GuardServiceDeps {
  /** Read on every call: a change in Settings applies at once. */
  settings: () => GuardSettings;
  /** The project's own rules; loaded once per run. */
  loadProjectRules: (projectCheckout: string) => GuardRule[];
  audit: Pick<AgentAuditLog, 'append'>;
  now?: () => number;
}

interface RunEntry {
  state: GuardRunState;
  /** The project rules, loaded when the run's first call arrives. */
  project: GuardRule[];
}

const EDIT_WITHOUT_READ_DESCRIPTION = 'A file edited that the agent never read in this run';

/**
 * Judges each tool call of a run against the built-in rules, the project's
 * rules and the user's settings (S-71). A detector, not a sandbox: it sees the
 * call after the agent emitted it. Nothing here throws into the run.
 */
export class GuardService implements ToolGuard {
  private readonly runs = new Map<string, RunEntry>();
  private readonly listeners: Array<(e: GuardTriggeredEvent) => void> = [];

  constructor(private readonly deps: GuardServiceDeps) {}

  onTriggered(listener: (e: GuardTriggeredEvent) => void): void {
    this.listeners.push(listener);
  }

  inspect(run: ToolGuardRun, call: { name: string; input: unknown }): GuardHit[] {
    try {
      const settings = normalizeGuardSettings(this.deps.settings());
      if (!settings.enabled) return [];
      const entry = this.entryFor(run);
      const rules = mergeRules(settings, entry.project);
      const hits = evaluateGuards({
        agentId: run.agentId,
        tool: call.name,
        toolInput: call.input,
        rules,
        settings,
        state: entry.state,
      });
      for (const hit of hits) this.report(run, hit, rules);
      return hits;
    } catch {
      return [];
    }
  }

  endRun(runId: RunId): void {
    this.runs.delete(runId);
  }

  private entryFor(run: ToolGuardRun): RunEntry {
    const existing = this.runs.get(run.runId);
    if (existing) return existing;
    let project: GuardRule[] = [];
    try {
      project = this.deps.loadProjectRules(run.projectCheckout);
    } catch {
      project = []; // the built-ins still apply
    }
    const entry: RunEntry = { state: newGuardRunState(), project };
    this.runs.set(run.runId, entry);
    return entry;
  }

  private report(run: ToolGuardRun, hit: GuardHit, rules: readonly GuardRule[]): void {
    try {
      this.deps.audit.append({
        ts: (this.deps.now ?? Date.now)(),
        agentId: run.agentId,
        project: run.project,
        tool: `guard:${hit.ruleId}`,
        runId: run.runId,
      });
    } catch {
      /* the audit trail must never break a run */
    }
    const description =
      hit.ruleId === EDIT_WITHOUT_READ
        ? EDIT_WITHOUT_READ_DESCRIPTION
        : (rules.find((r) => r.id === hit.ruleId) ?? BUILTIN_GUARDS.find((r) => r.id === hit.ruleId))?.description ?? '';
    const event: GuardTriggeredEvent = {
      project: run.project,
      runId: run.runId,
      agentId: run.agentId,
      ruleId: hit.ruleId,
      action: hit.action,
      tool: hit.tool,
      kind: hit.kind,
      description,
    };
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* a surface that fails must not break the others or the run */
      }
    }
  }
}
