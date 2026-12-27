/**
 * S-116: an oversized instructions file fills the agent's context from the first
 * turn. Devia measures it for free and offers to split it.
 */
export const AGENT_INSTRUCTIONS_MAX_CHARS = 40_000;

/** Root files measured, in tie-break order. */
export const AGENT_INSTRUCTIONS_FILES = ['AGENTS.md', 'CLAUDE.md'] as const;

export type AgentInstructionsFile = (typeof AGENT_INSTRUCTIONS_FILES)[number];

export interface AgentInstructionsHealth {
  file: AgentInstructionsFile;
  chars: number;
  approxTokens: number;
}
