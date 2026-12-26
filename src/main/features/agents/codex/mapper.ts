import type { AgentRunPlan, DeliveryResolution, PrepareResult } from '../domain';
import { LegacyMapper } from '../infrastructure/legacy/legacy-mapper';

/**
 * Codex: the def-driven mapper plus the one step only Codex needs. It loads a
 * project's `.codex/config.toml` (where Devia's MCP servers go) only for
 * folders it trusts, so the run folder is trusted before launching.
 */
export class CodexMapper extends LegacyMapper {
  override prepareRun(plan: AgentRunPlan, systemPrompt: string, delivery: DeliveryResolution): PrepareResult {
    this.deps.ensureCodexTrust?.(plan.cwd);
    return super.prepareRun(plan, systemPrompt, delivery);
  }
}
