import type { RunId } from '../../../shared/domain/agent';
import type { GuardHit } from '../../../shared/domain/guards';

/** The run a tool call belongs to. `projectCheckout` is where the project's own guard rules live. */
export interface ToolGuardRun {
  runId: RunId;
  project: string;
  projectCheckout: string;
  agentId: string;
}

/**
 * Judges the tool calls a run emits (S-71). The runner core calls it at its
 * single `tool_use` point, for every agent, and only acts on a `stop` hit.
 */
export interface ToolGuard {
  /** Called for each NEW tool_use of a run. Never throws. Returns the hits it acted on. */
  inspect(run: ToolGuardRun, call: { name: string; input: unknown }): GuardHit[];
  /** The run ended: forget its state. */
  endRun(runId: RunId): void;
}
