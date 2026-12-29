import { createHash, randomUUID } from 'node:crypto';
import { IPC } from '../../../shared/contracts/ipc-channels';
import type { Feature, FeatureContext } from '../../shared/feature';
import { normalizeCrossAgentConfig } from '../../../shared/domain/cross-agent-config';
import { isRoleSplit, type RoleAgentMap, type WorkerRole, type WorkerRun } from '../../../shared/domain/cross-agent';
import type { ConfigRepository, ProjectRegistry, ReviewReceiptSink, StateStore } from '../../shared/ports';
import type { EffectiveAgentResolver } from '../../shared/effective-agent-resolver';
import type { RunGateway } from '../../shared/run-gateway';
import { createRunCompletion } from '../../shared/run-completion';
import type { WorktreeRef } from '../git/domain/worktree-ref';
import type { EnsureWorktreeResult } from '../git/infrastructure/cli-git-worktree-manager';
import { AssignAgentsUseCase } from './application/assign-agents.use-case';
import { SetRoleAgentsUseCase } from './application/set-role-agents.use-case';
import { SetDualReviewUseCase } from './application/set-dual-review.use-case';
import { SetWorkerContextUseCase } from './application/set-worker-context.use-case';
import { resolveWorkerBlocks, sanitizeWorkerContext, type AppliedWorkerBlocks } from '../../../shared/domain/worker-context';
import { DEFAULT_DUAL_REVIEW, sanitizeDualReview, type DualReviewMode } from '../../../shared/domain/dual-review';
import { treeIdentity as defaultTreeIdentity } from '../../shared/tree-identity';
import { inspectWorktree } from './application/inspect-worktree';
import { mergeBaseWithDefault } from './application/review-base';
import { ReviewDualUseCase, type ReviewDualRequest } from './application/review-dual.use-case';
import { integrateWorker } from './application/integrate-worker';
import {
  listAvailableAgents,
  resolveWorkerAgent,
  type WorkerAgentDeps,
} from './application/resolve-worker-agent';
import { SpawnWorkerUseCase, type SpawnWorkerRequest } from './application/spawn-worker.use-case';
import { createWorkerRegistry, type WorkerRegistry } from './application/worker-registry';
import type { GitRunner } from './infrastructure/git-runner';

/** The context of a worker run: its role in the registry, the setting on its BASE project. */
export function workerContextLookup(
  workers: Pick<WorkerRegistry, 'roleOf'>,
  projects: Pick<ProjectRegistry, 'find'>,
): (project: string, runKey: string) => AppliedWorkerBlocks | null {
  return (project, runKey) => {
    const role = workers.roleOf(runKey);
    if (role === null) return null;
    const config = projects.find(project)?.workerContext;
    const blocks = resolveWorkerBlocks(role, config);
    return blocks && { ...blocks, level: config?.[role]?.level === 'minimal' ? 'minimal' : 'custom' };
  };
}

export interface CrossAgentBuildDeps {
  config: Pick<ConfigRepository, 'get' | 'deviaDir'>;
  registry: Pick<ProjectRegistry, 'find' | 'getOrCreate'>;
  /** The agent catalog: a role may only be mapped to a known CLI agent. */
  agents: { get(id: string): { providerType?: string | undefined } | null | undefined };
  state: StateStore;
  /** Agent ids whose CLI can skip what it loads by itself. */
  cliBlockSupport: () => string[];
  effective: Pick<EffectiveAgentResolver, 'forRun'>;
  detector: WorkerAgentDeps['detector'];
  /** The run gateway: workers are started and observed through it. */
  gateway: RunGateway;
  /** Stops the run under a run key. */
  stopRun: (runKey: string) => boolean;
  git: GitRunner;
  /** Creates a worker worktree from an explicit base (never the config's base ref). */
  ensureWorktree: (ref: WorktreeRef, baseRef: string) => EnsureWorktreeResult;
  /** Absolute checkout of a workspace project, or null when it is outside the workspace. */
  projectDir: (project: string, workspaceRoot: string) => string | null;
  /** Where `devia_review_dual` records its receipt on the kanban task (S-69). */
  reviewReceipts: ReviewReceiptSink;
  /** HEAD or `<HEAD>+<tree>`; injectable for tests. Defaults to the real git identity. */
  treeIdentity?: (cwd: string) => string | undefined;
}

export interface CrossAgentBuilt {
  /** Runs one worker and returns the report the controller reads. */
  spawnWorker: (call: SpawnWorkerRequest) => Promise<string>;
  /** Usable agents as of the last scan: execute() needs a synchronous answer. */
  usableAgentCount: () => number;
  refreshAgents: () => Promise<void>;
  /** `devia_review_dual`: two independent reviewers; returns the text the controller reads. */
  reviewDual: (call: ReviewDualRequest) => Promise<string>;
  /** The project's dual-review mode (default `sensitive`). */
  dualReviewModeOf: (project: string) => DualReviewMode;
  /** Cancels every worker the controller started; returns how many. */
  cancelWorkers: (parentKey: string) => number;
  registry: WorkerRegistry;
  /** Null when the run is not a worker or its role gets everything. */
  workerContextOf: (project: string, runKey: string) => AppliedWorkerBlocks | null;
  /** Registers the renderer surface: `worker:changed` events and the cancel/list channels. */
  feature: Feature;
  /** `devia_assign_agents`: what to ask per project, and what to save. */
  assignAgents: AssignAgentsUseCase;
  roleAgentsOf: (project: string) => RoleAgentMap;
}

/**
 * Composes the cross-agent workers (S-56): the registry, the spawn use case and
 * the lookups `execute()` needs. Limits are read from the config on every
 * decision, so changing them in Settings needs no restart.
 */
export function buildCrossAgentFeature(deps: CrossAgentBuildDeps): CrossAgentBuilt {
  const cfg = () => normalizeCrossAgentConfig(deps.config.get().crossAgent);
  // Set once the feature registers: before that nobody is listening.
  let announce: ((run: WorkerRun) => void) | null = null;
  const registry = createWorkerRegistry({
    maxConcurrent: () => cfg().maxConcurrent,
    maxPerTurn: () => cfg().maxPerTurn,
    onChange: (run) => {
      // The relay (Telegram) follows workers through the gateway; the renderer through `worker:changed`.
      deps.gateway.publish({ type: 'worker', project: run.parentKey, worker: { ...run } });
      announce?.(run);
    },
  });

  let usable = 0;
  const refreshAgents = async (): Promise<void> => {
    try {
      usable = (await listAvailableAgents(deps)).length;
    } catch {
      /* keep the last known count: a failed scan must not hide the tool */
    }
  };

  const headOf = (cwd: string): string | null => {
    const result = deps.git.run(cwd, ['rev-parse', 'HEAD']);
    return result.ok && result.stdout.length > 0 ? result.stdout : null;
  };

  const useCase = new SpawnWorkerUseCase({
    config: cfg,
    resolveAgent: (project: string, role: WorkerRole, sessionId?: string) =>
      resolveWorkerAgent(deps, project, role, sessionId),
    registry,
    completion: createRunCompletion(deps.gateway),
    submit: (project, text, opts) => deps.gateway.submit(project, text, opts),
    stop: deps.stopRun,
    deviaDir: () => deps.config.deviaDir(),
    projectDir: (project) => deps.projectDir(project, deps.config.get().workspaceRoot),
    headOf,
    ensureWorktree: deps.ensureWorktree,
    newId: () => randomUUID(),
    integrate: (input) => integrateWorker({ git: deps.git }, input),
    inspect: (cwd) => inspectWorktree(deps.git, cwd),
    roleIsSplit: (project, role) => isRoleSplit(deps.registry.find(project)?.roleAgents, role),
  });

  const reviewDualUseCase = new ReviewDualUseCase({
    config: cfg,
    registry,
    completion: createRunCompletion(deps.gateway),
    submit: (project, text, opts) => deps.gateway.submit(project, text, opts),
    stop: deps.stopRun,
    deviaDir: () => deps.config.deviaDir(),
    projectDir: (project) => deps.projectDir(project, deps.config.get().workspaceRoot),
    headOf,
    ensureWorktree: deps.ensureWorktree,
    removeWorktree: (ref) => {
      // Best effort, base checkout first: a failed cleanup must never hide a verdict.
      deps.git.run(ref.baseProject, ['worktree', 'remove', '--force', ref.worktreeDir]);
      deps.git.run(ref.baseProject, ['branch', '-D', ref.branch]);
    },
    newId: () => randomUUID(),
    inspect: (cwd) => inspectWorktree(deps.git, cwd),
    usableAgents: () => listAvailableAgents(deps),
    settings: (project) => {
      const record = deps.registry.find(project);
      const reviewer = record?.roleAgents?.reviewer;
      return {
        dualReview: sanitizeDualReview(record?.dualReview),
        ...(reviewer !== undefined && { roleReviewer: reviewer }),
      };
    },
    identity: deps.treeIdentity ?? defaultTreeIdentity,
    baseFor: (cwd) => mergeBaseWithDefault(deps.git, cwd),
    isAncestor: (cwd, ancestor, descendant) => deps.git.run(cwd, ['merge-base', '--is-ancestor', ancestor, descendant]).ok,
    commitCount: (cwd, base, head) => {
      const out = deps.git.run(cwd, ['rev-list', '--count', `${base}..${head}`]);
      const n = Number.parseInt(out.stdout, 10);
      return out.ok && Number.isFinite(n) ? n : null;
    },
    guard: (cwd) => {
      // HEAD, the working tree and every ref except the throwaway reviewer branches.
      const head = deps.git.run(cwd, ['rev-parse', 'HEAD']).stdout;
      const status = deps.git.run(cwd, ['status', '--porcelain']).stdout;
      const refs = deps.git
        .run(cwd, ['for-each-ref', '--format=%(refname) %(objectname)'])
        .stdout.split('\n')
        .filter((line) => !line.startsWith('refs/heads/devia/session-'))
        .join('\n');
      return createHash('sha256').update(`${head}\n${status}\n${refs}`).digest('hex');
    },
    sink: deps.reviewReceipts,
    now: () => new Date().toISOString(),
  });

  const assignAgents = new AssignAgentsUseCase({
    available: () => listAvailableAgents(deps),
    mainAgentId: (project) => deps.effective.forRun(project).agentId,
    current: (project) => deps.registry.find(project)?.roleAgents ?? {},
    save: (project, map) =>
      new SetRoleAgentsUseCase({ agents: deps.agents, projects: deps.registry, state: deps.state }).execute(project, map),
  });

  const feature: Feature = {
    id: 'cross-agent',
    register(ctx: FeatureContext): void {
      // A state change is rare (queued, running, done), so no throttle is needed.
      announce = (run) => ctx.send('worker:changed', { parentKey: run.parentKey, worker: run });
      ctx.ipc.handle(IPC.workerCancel, (_e, workerId: unknown) =>
        typeof workerId === 'string' ? registry.cancel(workerId) : false);
      ctx.ipc.handle(IPC.workerCancelAll, (_e, parentKey: unknown) =>
        typeof parentKey === 'string' ? registry.cancelParent(parentKey) : 0);
      ctx.ipc.handle(IPC.workerList, (_e, parentKey: unknown) =>
        typeof parentKey === 'string' ? registry.list(parentKey) : []);
      ctx.ipc.handle(IPC.crossAgentDualReviewGet, (_e, project: unknown) =>
        typeof project === 'string' && project.length > 0
          ? sanitizeDualReview(deps.registry.find(project)?.dualReview)
          : { ...DEFAULT_DUAL_REVIEW });
      ctx.ipc.handle(IPC.crossAgentDualReviewSet, (_e, project: unknown, value: unknown) => {
        const res = new SetDualReviewUseCase({ agents: deps.agents, projects: deps.registry, state: deps.state }).execute(
          typeof project === 'string' ? project : '',
          value as never,
        );
        return res.accepted ? { ok: true } : { ok: false, error: res.reason };
      });
      ctx.ipc.handle(IPC.crossAgentRolesGet, (_e, project: unknown) => {
        const record = typeof project === 'string' && project.length > 0 ? deps.registry.find(project) : undefined;
        return {
          agents: record?.roleAgents ?? {},
          context: sanitizeWorkerContext(record?.workerContext),
          cliBlockSupport: deps.cliBlockSupport(),
        };
      });
      ctx.ipc.handle(IPC.crossAgentRolesSet, (_e, project: unknown, value: unknown) => {
        const res = new SetWorkerContextUseCase({ agents: deps.agents, projects: deps.registry, state: deps.state }).execute(
          project,
          value,
        );
        return res.accepted ? { ok: true } : { ok: false, error: res.reason };
      });
    },
    onBeforeQuit(): void {
      announce = null;
    },
  };

  return {
    spawnWorker: async (call) => (await useCase.execute(call)).rendered,
    reviewDual: async (call) => (await reviewDualUseCase.execute(call)).rendered,
    dualReviewModeOf: (project) => sanitizeDualReview(deps.registry.find(project)?.dualReview).mode,
    usableAgentCount: () => usable,
    refreshAgents,
    cancelWorkers: (parentKey) => registry.cancelParent(parentKey),
    registry,
    workerContextOf: workerContextLookup(registry, deps.registry),
    feature,
    assignAgents,
    roleAgentsOf: (project) => deps.registry.find(project)?.roleAgents ?? {},
  };
}
