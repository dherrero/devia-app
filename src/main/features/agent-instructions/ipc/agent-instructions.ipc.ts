import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { AgentInstructionsHealth } from '../../../../shared/domain/agent-instructions';
import type { FeatureContext } from '../../../shared/feature';
import type { ConfigRepository } from '../../../shared/ports';
import { resolveInsideWorkspace } from '../../../shared/workspace-paths';
import { measureInstructions } from '../application/measure-instructions';

export interface AgentInstructionsIpcDeps {
  config: ConfigRepository;
  /** Injected by the composition root: this feature does not import code-graph. */
  hasGraph: (projectAbs: string) => boolean;
}

export function registerAgentInstructionsIpc(ctx: FeatureContext, deps: AgentInstructionsIpcDeps): void {
  ctx.ipc.handle(IPC.agentInstructionsHealth, (_e, project: unknown): AgentInstructionsHealth | null => {
    if (typeof project !== 'string' || project.trim() === '') {
      throw new Error('project must be a non-empty string');
    }
    const { abs } = resolveInsideWorkspace(deps.config, project);
    return deps.hasGraph(abs) ? measureInstructions(abs) : null;
  });
}
