import type { ProjectRegistry, StateStore } from '../../../shared/ports';
import { WORKER_ROLES } from '../../../../shared/domain/cross-agent';
import { sanitizeWorkerContext, type ProjectWorkerContext, type WorkerRoles } from '../../../../shared/domain/worker-context';
import { validateRoleAgents, type AgentCatalog } from './set-role-agents.use-case';

export type SetWorkerContextResult =
  | { accepted: true; value: WorkerRoles }
  | { accepted: false; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Null when anything would be lost by sanitising: a save must fail, never drop silently. */
function parseContext(raw: unknown): ProjectWorkerContext | null {
  if (!isRecord(raw)) return null;
  const clean = sanitizeWorkerContext(raw);
  for (const [role, entry] of Object.entries(raw)) {
    if (!(WORKER_ROLES as readonly string[]).includes(role) || !isRecord(entry)) return null;
    if (Object.keys(entry).some((key) => key !== 'level' && key !== 'blocks')) return null;
    if (entry['level'] === 'full') continue;
    const saved = clean[role as keyof ProjectWorkerContext];
    if (!saved) return null;
    const blocks = entry['blocks'];
    const known = saved.blocks;
    if (known && isRecord(blocks) && Object.keys(blocks).some((key) => !Object.hasOwn(known, key))) return null;
  }
  return clean;
}

/**
 * Saves the agent and the context level of each worker role in one step. The
 * payload crosses IPC, and nothing is saved unless both halves are valid.
 */
export class SetWorkerContextUseCase {
  constructor(private readonly deps: {
    agents: AgentCatalog;
    projects: Pick<ProjectRegistry, 'find' | 'getOrCreate'>;
    state: StateStore;
  }) {}

  execute(projectPath: unknown, payload: unknown): SetWorkerContextResult {
    if (typeof projectPath !== 'string' || projectPath.length === 0) {
      return { accepted: false, reason: 'INVALID_PROJECT' };
    }
    if (!isRecord(payload)) return { accepted: false, reason: 'INVALID_PAYLOAD' };
    const stored = this.deps.projects.find(projectPath)?.roleAgents;
    const agents = validateRoleAgents(payload['agents'], this.deps.agents, stored);
    if (!agents.accepted) return agents;
    const context = parseContext(payload['context']);
    if (!context) return { accepted: false, reason: 'INVALID_CONTEXT' };
    const record = this.deps.projects.getOrCreate(projectPath);
    record.roleAgents = agents.map;
    record.workerContext = context;
    this.deps.state.save();
    return { accepted: true, value: { agents: agents.map, context } };
  }
}
