import * as fs from 'node:fs';
import { loadOwnJson, writeFileAtomic } from './safe-file';
import * as path from 'node:path';
import type {
  ConfigRepository,
  PinnedStore,
  ProjectRegistry,
  SessionStore,
  StateStore,
} from '../ports';
import { sanitizeRoleAgents } from '../../../shared/domain/cross-agent';
import { sanitizeDualReview, type ProjectDualReview } from '../../../shared/domain/dual-review';
import { sanitizeWorkerContext, type ProjectWorkerContext } from '../../../shared/domain/worker-context';

interface PersistedProject {
  newSession: boolean;
  activeSessionId: string | null;
  agentSessionId?: string | null;
  agentSessionAgentId?: string | null;
  /** S-53: project-level agent override. Absent = follow the global default. */
  preferredAgentId?: string | null;
  /** S-56: role → agent for cross-agent workers. Absent = every role runs with the main agent. */
  roleAgents?: Record<string, string>;
  /** S-69: dual review setting. Absent = the default (sensitive, automatic reviewers). */
  dualReview?: ProjectDualReview;
  /** Context level per worker role. Absent = every role gets everything. */
  workerContext?: ProjectWorkerContext;
}

interface PersistedState {
  pinnedProjects: string[];
  projects: Record<string, PersistedProject>;
}

type WorkspaceState = PersistedState;

/**
 * Aggregates state.json: toggles + per-project session metadata + the pinned
 * list. Storage lives next to `devia-app.config.json` (~/.devia-app/) so
 * users can wipe the whole app state by removing one directory.
 */
export class FsStateStore implements StateStore {
  constructor(private readonly deps: {
    config: ConfigRepository;
    registry: ProjectRegistry;
    pinned: PinnedStore;
    sessions: SessionStore;
  }) {}

  /** Set when state.json exists but could not be read: saving would erase it. */
  private blocked = false;
  /** State of the workspaces that are not open, by root. */
  private others: Record<string, WorkspaceState> = {};

  private stateFile(): string {
    return path.join(this.deps.config.deviaDir(), 'state.json');
  }

  save(): void {
    if (this.blocked) {
      console.error('[persistence] state.json could not be read: not saving over it');
      return;
    }
    const payload = {
      ...this.snapshot(),
      ...(Object.keys(this.others).length > 0 && { workspaces: this.others }),
    };
    try {
      writeFileAtomic(this.stateFile(), JSON.stringify(payload, null, 2));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[persistence] save failed:', message);
    }
  }

  switchWorkspace(from: string, to: string): void {
    this.others[path.resolve(from)] = this.snapshot();
    for (const name of this.deps.registry.paths()) this.deps.registry.delete(name);
    this.deps.pinned.set([]);
    const next = this.others[path.resolve(to)];
    delete this.others[path.resolve(to)];
    if (next) this.restore(next);
    this.save();
  }

  private snapshot(): PersistedState {
    const projects: Record<string, PersistedProject> = {};
    for (const [name, record] of this.deps.registry.entries()) {
      projects[name] = {
        newSession: record.newSession,
        activeSessionId: record.activeSessionId,
        agentSessionId: record.agentSessionId,
        agentSessionAgentId: record.agentSessionAgentId,
        ...(record.preferredAgentId ? { preferredAgentId: record.preferredAgentId } : {}),
        ...(record.roleAgents && Object.keys(record.roleAgents).length > 0 ? { roleAgents: record.roleAgents } : {}),
        ...(record.dualReview && !isDefaultDualReview(record.dualReview) ? { dualReview: record.dualReview } : {}),
        ...(record.workerContext && Object.keys(record.workerContext).length > 0 ? { workerContext: record.workerContext } : {}),
      };
    }
    return { pinnedProjects: this.deps.pinned.list(), projects };
  }

  load(): void {
    let data: (Partial<PersistedState> & { workspaces?: Record<string, WorkspaceState> }) | null;
    try {
      data = loadOwnJson(this.stateFile(), (value) =>
        value !== null && typeof value === 'object' ? (value as NonNullable<typeof data>) : null);
    } catch (error) {
      console.error('[persistence] load failed:', (error as Error).message);
      this.blocked = true;
      return;
    }
    if (data === null) return;
    this.others = data.workspaces ?? {};
    this.restore(data);
  }

  private restore(data: Partial<PersistedState>): void {
    const { workspaceRoot } = this.deps.config.get();
    // With the whole workspace missing (unmounted drive, renamed parent) nothing
    // can be judged as deleted, so everything is kept.
    const root = workspaceRoot && fs.existsSync(workspaceRoot) ? workspaceRoot : null;

    // Pinned list: drop entries whose folder no longer exists so the sidebar
    // doesn't render dangling pins after the user deletes a project.
    if (Array.isArray(data.pinnedProjects)) {
      const survivors = data.pinnedProjects.filter((p): p is string =>
        typeof p === 'string'
        && p.length > 0
        && (!root || fs.existsSync(path.join(root, p))),
      );
      this.deps.pinned.set(survivors);
    }

    for (const [name, info] of Object.entries(data.projects ?? {})) {
      if (root && !fs.existsSync(path.join(root, name))) continue;
      const record = this.deps.registry.getOrCreate(name);
      record.newSession = info?.newSession ?? true;
      record.activeSessionId = this.deps.sessions.isValidSessionId(info?.activeSessionId)
        ? info.activeSessionId
        : null;
      // Restore agent-generated session ID. Only set if the agent confirmed it.
      record.agentSessionId = typeof info?.agentSessionId === 'string'
        ? info.agentSessionId
        : null;
      // The agent that owns that session id. Legacy state (pre this field) has
      // no owner → null → resume is skipped until the active agent re-confirms,
      // which is the safe behaviour (never resume another agent's session).
      record.agentSessionAgentId = typeof info?.agentSessionAgentId === 'string'
        ? info.agentSessionAgentId
        : null;
      record.preferredAgentId = typeof info?.preferredAgentId === 'string' && info.preferredAgentId.length > 0
        ? info.preferredAgentId
        : null;
      record.roleAgents = sanitizeRoleAgents(info?.roleAgents);
      record.dualReview = sanitizeDualReview(info?.dualReview);
      record.workerContext = sanitizeWorkerContext(info?.workerContext);
    }
  }
}

function isDefaultDualReview(v: ProjectDualReview): boolean {
  return v.mode === 'sensitive' && (v.reviewers === undefined || v.reviewers.length === 0);
}
