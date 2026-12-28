import { LOCAL_PROVIDER_ID, LOCAL_TOKEN_ENV, localOpenAiUrl, type LocalRunModel } from '../../../../shared/domain/local-model';
import type { AgentRunPlan, DeliveryResolution, PrepareResult } from '../domain';
import { LegacyMapper } from '../infrastructure/legacy/legacy-mapper';

/**
 * S-117: a provider for this run only. `-c` wins over the user's `config.toml`;
 * each value is a TOML string (JSON quoting is valid TOML).
 */
function localProviderArgs(local: LocalRunModel): string[] {
  const key = `model_providers.${LOCAL_PROVIDER_ID}`;
  return [
    `model_provider=${JSON.stringify(LOCAL_PROVIDER_ID)}`,
    `${key}.name="Devia local"`,
    `${key}.base_url=${JSON.stringify(localOpenAiUrl(local))}`,
    `${key}.env_key=${JSON.stringify(LOCAL_TOKEN_ENV)}`,
    `${key}.wire_api="responses"`,
    `model_context_window=${local.contextWindow}`,
  ].flatMap((override) => ['-c', override]);
}

/**
 * Codex: the def-driven mapper plus what only Codex needs. It loads a
 * project's `.codex/config.toml` (where Devia's MCP servers go) only for
 * folders it trusts, so the run folder is trusted before launching.
 */
export class CodexMapper extends LegacyMapper {
  override prepareRun(plan: AgentRunPlan, systemPrompt: string, delivery: DeliveryResolution): PrepareResult {
    this.deps.ensureCodexTrust?.(plan.cwd);
    const prepared = super.prepareRun(plan, systemPrompt, delivery);
    const local = plan.localModel;
    if (!prepared.ok || !local) return prepared;
    return {
      ok: true,
      run: {
        ...prepared.run,
        args: [...prepared.run.args, ...localProviderArgs(local)],
        agentEnv: { ...prepared.run.agentEnv, [LOCAL_TOKEN_ENV]: local.token },
      },
    };
  }
}
