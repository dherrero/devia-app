import type { FeatureContext } from '../../../shared/feature';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { DetectedAgent } from '../domain/runtime-agent-def';
import { withLocalModels, type LocalModelServer } from '../../../../shared/domain/local-model';
import type { AgentHarnessView, DetectedAgentView } from '../../../../shared/domain/agent';
import type { ListAgentsUseCase } from '../application/list-agents.use-case';
import type { SelectAgentUseCase } from '../application/select-agent.use-case';
import type { SetAgentModelUseCase } from '../application/set-agent-model.use-case';
import type { SetAgentEnvUseCase } from '../application/set-agent-env.use-case';
import type { TestAgentUseCase } from '../application/test-agent.use-case';
import type { SetContextAgentUseCase } from '../application/set-context-agent.use-case';
import type { GetEffectiveAgentUseCase } from '../application/get-effective-agent.use-case';
import type { SetContextAgentInput } from '../../../../shared/domain/effective-agent';

export interface CliAdaptersIpcDeps {
  listAgents: ListAgentsUseCase;
  selectAgent: SelectAgentUseCase;
  setAgentModel: SetAgentModelUseCase;
  setAgentEnv: SetAgentEnvUseCase;
  testAgent: TestAgentUseCase;
  setContextAgent?: SetContextAgentUseCase;
  getEffectiveAgent?: GetEffectiveAgentUseCase;
  /** Called after a successful agent selection to invalidate the detection cache. */
  onAgentSelected?: () => void;
  /** The agent's harness capabilities (from its mapper), when known. */
  describe?: (agentId: string) => AgentHarnessView | undefined;
  /** S-117: the local model server, whose models join the picker. */
  localServer?: (agentId: string) => LocalModelServer | undefined;
}

export function toView(a: DetectedAgent, harness?: AgentHarnessView, local?: LocalModelServer): DetectedAgentView {
  const view: DetectedAgentView = {
    id: a.id,
    name: a.name,
    bin: a.bin,
    streamFormat: a.streamFormat,
    available: a.available,
    // New provider-type metadata (REV-AGENT-CORE-014): always present so the
    // renderer can label non-CLI providers without falling back to "no
    // detected" copy that misrepresents API / planned entries.
    providerType: a.providerType,
    applicability: a.applicability,
    selectable: a.selectable,
    models: withLocalModels(a.id, a.models.map((m) => ({ id: m.id, label: m.label })), local),
  };
  if (a.configured !== undefined) view.configured = a.configured;
  if (a.unavailableReason) view.unavailableReason = a.unavailableReason;
  if (a.eventParser) view.eventParser = a.eventParser;
  if (a.promptViaStdin) view.promptViaStdin = a.promptViaStdin;
  if (a.promptInputFormat) view.promptInputFormat = a.promptInputFormat;
  if (a.reasoningOptions) {
    view.reasoningOptions = a.reasoningOptions.map((r) => ({ id: r.id, label: r.label }));
  }
  if (a.envOverrideKeys) view.envOverrideKeys = [...a.envOverrideKeys];
  if (a.installUrl) view.installUrl = a.installUrl;
  if (a.docsUrl) view.docsUrl = a.docsUrl;
  if (a.authStatus) view.authStatus = a.authStatus;
  if (a.authMessage) view.authMessage = a.authMessage;
  if (a.path) view.path = a.path;
  if (a.version !== undefined) view.version = a.version;
  if (harness) view.harness = { ...harness };
  return view;
}

export function registerCliAdaptersIpc(ctx: FeatureContext, deps: CliAdaptersIpcDeps): void {
  ctx.ipc.handle(IPC.agentsList, async () => {
    const detected = await deps.listAgents.execute();
    return detected.map((a) => toView(a, deps.describe?.(a.id), deps.localServer?.(a.id)));
  });

  ctx.ipc.handle(IPC.agentSelect, (_e, agentId: string) => {
    const result = deps.selectAgent.execute({ agentId });
    if (result.accepted) deps.onAgentSelected?.();
    ctx.send('agent:changed', { agentId: result.agentId });
    // The global default moved: every project without its own agent changed too.
    if (result.accepted) ctx.send('agents:effective-changed', {});
    return result;
  });

  ctx.ipc.handle(IPC.agentSetContext, (_e, input: SetContextAgentInput) => {
    if (!deps.setContextAgent) throw new Error('setContextAgent is not wired');
    const result = deps.setContextAgent.execute(input);
    if (result.accepted) {
      ctx.send('agents:effective-changed', {
        projectPath: input.projectPath,
        ...(input.sessionId !== undefined && { sessionId: input.sessionId }),
      });
    }
    return result;
  });

  ctx.ipc.handle(IPC.agentEffective, (_e, input: { projectPath: string; sessionId?: string }) => {
    if (!deps.getEffectiveAgent) throw new Error('getEffectiveAgent is not wired');
    return deps.getEffectiveAgent.execute(input);
  });

  ctx.ipc.handle(IPC.agentSetModel, (_e, input: { agentId: string; model?: string | null; reasoning?: string | null }) =>
    deps.setAgentModel.execute(input));

  ctx.ipc.handle(IPC.agentSetEnv, (_e, input: { agentId: string; env: Record<string, string> }) =>
    deps.setAgentEnv.execute(input));

  ctx.ipc.handle(IPC.agentTest, async (_e, agentId: string) => {
    const result = await deps.testAgent.execute(agentId);
    // REV-TS-CLI-13-03: map full DetectedAgent → DetectedAgentView so the
    // renderer receives authStatus, diagnostic, and resolvedBin rather than
    // the minimal TestAgentResult that previously dropped those fields.
    // If the agent ID is unknown, return a minimal "not available" view.
    if ('id' in result) return toView(result as DetectedAgent, deps.describe?.(agentId), deps.localServer?.(agentId));
    // Unknown agent: return a minimal DetectedAgentView so the type contract holds.
    const msg = (result as { message?: string }).message;
    const notFound: DetectedAgentView = {
      id: agentId,
      name: agentId,
      bin: agentId,
      streamFormat: 'plain',
      models: [],
      available: false,
      providerType: 'cli',
      applicability: 'not-applicable',
      selectable: false,
      unavailableReason: `Unknown agent id "${agentId}".`,
      ...(msg !== undefined ? { authMessage: msg } : {}),
    };
    return notFound;
  });
}
