import { WORKER_ROLES, type RoleAgentMap, type WorkerRole } from './cross-agent';

export type WorkerContextLevel = 'full' | 'minimal' | 'custom';

export interface WorkerContextBlocks {
  method: boolean;
  skills: 'none' | 'project' | 'all';
  subagents: boolean;
  skillIndex: boolean;
  /** devia-memory tools, their protocol and the pre-injected memory. */
  memory: boolean;
  codeGraph: boolean;
  /** User MCP server ids, or every one of them. */
  mcpServers: 'all' | string[];
  kanban: 'read' | 'read-comment' | 'all';
  todo: boolean;
  /** The CLI also loads its own skills and MCP servers. */
  cliOwnContext: boolean;
  shortPrompt: boolean;
}

/** The blocks a run is trimmed to, with the level the user chose for them. */
export type AppliedWorkerBlocks = WorkerContextBlocks & { level: Exclude<WorkerContextLevel, 'full'> };

export interface WorkerRoleContext {
  level: WorkerContextLevel;
  blocks?: WorkerContextBlocks;
}

export type ProjectWorkerContext = Partial<Record<WorkerRole, WorkerRoleContext>>;

export interface WorkerRoles {
  agents: RoleAgentMap;
  context: ProjectWorkerContext;
}

export interface WorkerRolesView extends WorkerRoles {
  /** Agent ids that can honour `cliOwnContext: false`, at least in part. */
  cliBlockSupport: string[];
}

const FLAGS = [
  'method', 'subagents', 'skillIndex', 'memory', 'codeGraph', 'todo', 'cliOwnContext', 'shortPrompt',
] as const;

export function minimalBlocks(role: WorkerRole): WorkerContextBlocks {
  return {
    method: false,
    skills: 'none',
    subagents: false,
    skillIndex: false,
    memory: false,
    codeGraph: false,
    mcpServers: [],
    kanban: role === 'implementer' ? 'read-comment' : 'read',
    todo: true,
    cliOwnContext: false,
    shortPrompt: true,
  };
}

/** Null means "full": the run is composed exactly as without this feature. */
export function resolveWorkerBlocks(
  role: WorkerRole,
  config: ProjectWorkerContext | undefined,
): WorkerContextBlocks | null {
  const entry = config?.[role];
  if (entry?.level === 'minimal') return minimalBlocks(role);
  if (entry?.level === 'custom') return entry.blocks ?? null;
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function parseBlocks(raw: unknown): WorkerContextBlocks | null {
  const v = record(raw);
  if (!v || FLAGS.some((flag) => typeof v[flag] !== 'boolean')) return null;
  const { skills, kanban, mcpServers } = v;
  if (skills !== 'none' && skills !== 'project' && skills !== 'all') return null;
  if (kanban !== 'read' && kanban !== 'read-comment' && kanban !== 'all') return null;
  const servers = mcpServers === 'all'
    ? 'all'
    : Array.isArray(mcpServers) && Array.from(mcpServers).every((id): id is string => typeof id === 'string' && id.length > 0)
      ? [...new Set(mcpServers)]
      : null;
  if (servers === null) return null;
  const flags = Object.fromEntries(FLAGS.map((flag) => [flag, v[flag]])) as Pick<WorkerContextBlocks, (typeof FLAGS)[number]>;
  return { ...flags, skills, kanban, mcpServers: servers };
}

/** Repair a persisted or renderer-supplied setting. An invalid entry is dropped, which means "full". */
export function sanitizeWorkerContext(raw: unknown): ProjectWorkerContext {
  const source = record(raw);
  const out: ProjectWorkerContext = {};
  if (!source) return out;
  for (const role of WORKER_ROLES) {
    const entry = record(source[role]);
    if (entry?.['level'] === 'minimal') out[role] = { level: 'minimal' };
    if (entry?.['level'] === 'custom') {
      const blocks = parseBlocks(entry['blocks']);
      if (blocks) out[role] = { level: 'custom', blocks };
    }
  }
  return out;
}
