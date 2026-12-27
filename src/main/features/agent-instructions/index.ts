import type { Feature } from '../../shared/feature';
import { registerAgentInstructionsIpc, type AgentInstructionsIpcDeps } from './ipc/agent-instructions.ipc';

/** S-116: warns when a project's agent instructions are too big to be cheap. */
export function buildAgentInstructionsFeature(deps: AgentInstructionsIpcDeps): Feature {
  return {
    id: 'agent-instructions',
    register(ctx) {
      registerAgentInstructionsIpc(ctx, deps);
    },
  };
}
