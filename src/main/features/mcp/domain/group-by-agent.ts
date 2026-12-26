import type { McpAgentId, McpServerConfig } from '../../../../shared/domain/mcp';
import { isCodeModeAgent } from '../../code-mode/domain/code-mode-agents';

export interface AgentWrites {
  /** What each agent's native file must hold; an entry may be empty so the write still runs. */
  byAgent: Map<McpAgentId, McpServerConfig[]>;
  removedIdsByAgent: Map<McpAgentId, string[]>;
}

/**
 * S-50: a server behind the code-mode gateway must not ALSO be declared in the
 * agent's native file, or the agent would see it both ways and nothing would be saved.
 */
export function groupByAgent(servers: readonly McpServerConfig[]): AgentWrites {
  const byAgent = new Map<McpAgentId, McpServerConfig[]>();
  const removedIdsByAgent = new Map<McpAgentId, string[]>();
  for (const s of servers) {
    for (const agentId of s.agents ?? ['claude']) {
      const list = byAgent.get(agentId) ?? [];
      if (s.exposure === 'codemode' && isCodeModeAgent(agentId)) {
        removedIdsByAgent.set(agentId, [...(removedIdsByAgent.get(agentId) ?? []), s.id]);
      } else {
        list.push(s);
      }
      byAgent.set(agentId, list);
    }
  }
  return { byAgent, removedIdsByAgent };
}
