import { normalizeGuardSettings, type GuardRule } from '../../../shared/domain/guards';
import type { RunId } from '../../../shared/domain/agent';
import type { Feature, FeatureContext } from '../../shared/feature';
import type { RunGateway } from '../../shared/run-gateway';
import type { ConfigRepository } from '../../shared/ports';
import type { AgentAuditLog } from '../security/audit-log';
import { GuardService } from './application/guard.service';
import { loadProjectGuards } from './infrastructure/fs-guard-rules';

export interface GuardsBuildDeps {
  config: Pick<ConfigRepository, 'get'>;
  audit: Pick<AgentAuditLog, 'append'>;
  /** Where the Telegram relay hears about a hit. Absent = no relay line. */
  gateway?: Pick<RunGateway, 'publish'>;
  /** The project's own rules; defaults to reading `<checkout>/.devia/guards/`. */
  loadProjectRules?: (projectCheckout: string) => GuardRule[];
}

export interface GuardsBuilt {
  readonly feature: Feature;
  /** Hand it to the runner as its `toolGuard`. */
  readonly service: GuardService;
}

/**
 * Guards on the tool calls of every agent (S-71). The settings are read from
 * the config on every call, so changing them needs no restart.
 */
export function buildGuardsFeature(deps: GuardsBuildDeps): GuardsBuilt {
  const service = new GuardService({
    settings: () => normalizeGuardSettings(deps.config.get().guards),
    loadProjectRules: deps.loadProjectRules ?? ((dir) => loadProjectGuards(dir).rules),
    audit: deps.audit,
  });
  service.onTriggered((e) => {
    deps.gateway?.publish({
      type: 'guard',
      project: e.project,
      runId: e.runId as RunId,
      ruleId: e.ruleId,
      action: e.action,
      description: e.description,
      agentId: e.agentId,
      tool: e.tool,
    });
  });
  const feature: Feature = {
    id: 'guards',
    register(ctx: FeatureContext): void {
      service.onTriggered((e) => ctx.send('guard:triggered', e));
    },
  };
  return { feature, service };
}
