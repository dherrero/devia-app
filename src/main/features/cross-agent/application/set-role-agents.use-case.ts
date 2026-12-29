import type { ProjectRegistry, StateStore } from '../../../shared/ports';
import { MAIN_AGENT, WORKER_ROLES, type RoleAgentMap } from '../../../../shared/domain/cross-agent';

export type SetRoleAgentsResult =
  | { accepted: true; map: RoleAgentMap }
  | { accepted: false; reason: string };

export interface AgentCatalog {
  get(id: string): { providerType?: string | undefined } | null | undefined;
}

/**
 * An id equal to the stored one is kept unchecked: an agent removed later must
 * not make every save fail. Dispatch still refuses it, without substitution.
 */
export function validateRoleAgents(map: unknown, agents: AgentCatalog, stored: RoleAgentMap = {}): SetRoleAgentsResult {
  if (map === null || typeof map !== 'object' || Array.isArray(map)) {
    return { accepted: false, reason: 'INVALID_MAP' };
  }
  const clean: RoleAgentMap = {};
  for (const [role, agentId] of Object.entries(map)) {
    if (!(WORKER_ROLES as readonly string[]).includes(role)) {
      return { accepted: false, reason: `Unknown role "${role}".` };
    }
    if (typeof agentId !== 'string' || agentId.length === 0) {
      return { accepted: false, reason: `Invalid agent for role "${role}".` };
    }
    if (agentId === MAIN_AGENT || agentId === stored[role as keyof RoleAgentMap]) {
      clean[role as keyof RoleAgentMap] = agentId;
      continue;
    }
    const def = agents.get(agentId);
    if (!def) return { accepted: false, reason: `Unknown agent id "${agentId}".` };
    if ((def.providerType ?? 'cli') !== 'cli') {
      return { accepted: false, reason: `"${agentId}" is a ${def.providerType} provider — it cannot run instructions.` };
    }
    clean[role as keyof RoleAgentMap] = agentId;
  }
  return { accepted: true, map: clean };
}

/**
 * Saves which agent runs each worker role for a project (S-56). Input crosses
 * IPC and MCP: nothing is trusted. `{}` clears the map, so every role goes back
 * to the main agent. Takes effect on the next dispatch, so a running run is fine.
 */
export class SetRoleAgentsUseCase {
  constructor(private readonly deps: {
    agents: AgentCatalog;
    projects: Pick<ProjectRegistry, 'find' | 'getOrCreate'>;
    state: StateStore;
  }) {}

  execute(projectPath: string, map: RoleAgentMap): SetRoleAgentsResult {
    if (typeof projectPath !== 'string' || projectPath.length === 0) {
      return { accepted: false, reason: 'INVALID_PROJECT' };
    }
    const stored = this.deps.projects.find(projectPath)?.roleAgents;
    const result = validateRoleAgents(map, this.deps.agents, stored);
    if (!result.accepted) return result;
    this.deps.projects.getOrCreate(projectPath).roleAgents = result.map;
    this.deps.state.save();
    return result;
  }
}
