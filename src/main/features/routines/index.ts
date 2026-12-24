import * as path from 'node:path';
import type { Feature, FeatureContext } from '../../shared/feature';
import type { RoutineProjectLifecycle, RoutineSessions, RoutineWorktrees } from '../../shared/ports';
import type { Routine, RoutineRun } from '../../../shared/domain/routine';
import { isScheduledRoutine } from '../../../shared/domain/keep-awake';
import type { KanbanColumn, KanbanTask } from '../../../shared/domain/kanban';
import type { BoardPort, CycleTask } from './domain/board-cycle';
import type { RoutineGit } from './domain/git-ports';
import type { RoutineStore } from './domain/ports';
import { FsRoutineStore } from './infrastructure/fs-routine-store';
import { RoutineRunner, type RoutineRunPort } from './application/routine-runner';
import { RoutineScheduler } from './application/routine-scheduler';
import { createRoutineLifecycle } from './application/project-lifecycle';
import { createRoutinesHandlers, registerRoutinesIpc } from './ipc/routines.ipc';
import { createAgentRoutines, type AgentRoutinesPort } from './application/agent-routines';

export type { AgentRoutinesPort, AgentRoutinesCall, AgentRoutinesResult } from './application/agent-routines';

export type { BoardPort, CycleTask } from './domain/board-cycle';
export type { RoutineRunPort } from './application/routine-runner';
export { createCliRoutineGit } from './infrastructure/cli-routine-git';

/** What the routines feature needs from the kanban, expressed without importing that feature. */
export interface RoutinesBoardSource {
  specs(project: string): Array<{ id: string; title: string }>;
  specTasks(project: string, specId: string): KanbanTask[];
  moveTask(project: string, taskId: string, column: KanbanColumn): boolean;
}

export interface RoutinesDeps {
  /** Where `routines.json` lives (the Devia state dir). */
  deviaDir: () => string;
  board: RoutinesBoardSource;
  gateway: RoutineRunPort;
  sessions: RoutineSessions;
  worktrees: RoutineWorktrees;
  git: RoutineGit;
  /** True when the workspace-relative project exists inside the workspace. */
  validateProject(project: string): boolean;
  /** S-103: the routines, or the runs in progress, changed. */
  onChange?: () => void;
}

/** Decorates the store so every change is pushed to the renderer. */
class NotifyingStore implements RoutineStore {
  constructor(private readonly inner: RoutineStore, private readonly onChange: () => void) {}
  listRoutines(): Routine[] { return this.inner.listRoutines(); }
  saveRoutine(r: Routine): void { this.inner.saveRoutine(r); this.onChange(); }
  deleteRoutine(id: string): void { this.inner.deleteRoutine(id); this.onChange(); }
  listRuns(id: string): RoutineRun[] { return this.inner.listRuns(id); }
  saveRun(run: RoutineRun): void { this.inner.saveRun(run); this.onChange(); }
  renameProject(from: string, to: string): number { return this.inner.renameProject(from, to); }
  deleteProject(rel: string): number { return this.inner.deleteProject(rel); }
}

/** How long after launch the scheduler stops waiting for the renderer's first contact. */
export const RENDERER_READY_FALLBACK_MS = 20_000;

export interface RoutinesBuilt {
  readonly feature: Feature;
  /** Told by the workspace when a project moves or is trashed (consumed by workspace). */
  readonly lifecycle: RoutineProjectLifecycle;
  /** S-96: what the `devia_routines` agent tool calls (served by the main process). */
  readonly agentRoutines: AgentRoutinesPort;
  /** S-103: a routine with a next run, or a run in progress. */
  hasScheduledWork(): boolean;
}

export function buildRoutinesFeature(deps: RoutinesDeps): RoutinesBuilt {
  let scheduler: RoutineScheduler | null = null;
  let notify: () => void = () => undefined; // bound in register(), when the window plumbing exists
  let store: RoutineStore | null = null;
  let agentPort: AgentRoutinesPort | null = null;
  let liveRunner: RoutineRunner | null = null;
  // Created on first use: the lifecycle can be asked before register() runs.
  const getStore = (): RoutineStore =>
    (store ??= new NotifyingStore(
      new FsRoutineStore(path.join(deps.deviaDir(), 'routines.json')),
      () => notify(),
    ));
  const lifecycle = createRoutineLifecycle(getStore, () => notify());

  const feature: Feature = {
    id: 'routines',
    register(ctx: FeatureContext) {
      notify = (): void => {
        ctx.send('routines:changed', { at: Date.now() });
        deps.onChange?.();
      };
      const store = getStore();
      const board: BoardPort = {
        listSpecTasks: (project, specId): CycleTask[] =>
          deps.board.specTasks(project, specId).map((t) => ({
            id: t.id,
            title: t.title,
            body: t.body,
            column: t.column,
          })),
        moveTask: (project, taskId, column) => {
          deps.board.moveTask(project, taskId, column);
        },
      };
      const runner = new RoutineRunner({
        store,
        board,
        gateway: deps.gateway,
        sessions: deps.sessions,
        worktrees: deps.worktrees,
        git: deps.git,
        events: {
          // Both fire with the live-run list already updated, unlike the store writes around them.
          started: (e) => {
            ctx.send('routines:run-started', e);
            deps.onChange?.();
          },
          ended: (e) => {
            ctx.send('routines:run-ended', e);
            deps.onChange?.();
          },
        },
      });
      liveRunner = runner;
      scheduler = new RoutineScheduler({ store, executor: runner });
      const sched = scheduler;
      const handlers = createRoutinesHandlers({
        store,
        scheduler,
        validateProject: deps.validateProject,
        specExists: (project, specId) => deps.board.specs(project).some((s) => s.id === specId),
        onRendererContact: () => sched.markRendererReady(),
        activeRuns: () => runner.activeRuns(),
      });
      registerRoutinesIpc(ctx, handlers);
      // S-96: agents manage routines through the same handlers the panel uses.
      agentPort = createAgentRoutines({ handlers, store });
    },
    /** Starts ticking once the window exists, so recovered runs can show their session. */
    onReady() {
      scheduler?.start();
      // The clock waits for the renderer's first contact; if it never comes, start anyway.
      const fallback = setTimeout(() => scheduler?.markRendererReady(), RENDERER_READY_FALLBACK_MS);
      fallback.unref();
    },
    onBeforeQuit() {
      scheduler?.stop();
    },
  };

  // Callable from the start; it answers with an error until the feature has registered.
  const agentRoutines: AgentRoutinesPort = {
    call: (call, ctx) =>
      agentPort?.call(call, ctx) ?? { text: 'Routines are not ready yet.', isError: true },
  };

  const hasScheduledWork = (): boolean =>
    (liveRunner?.activeRuns().length ?? 0) > 0 || getStore().listRoutines().some(isScheduledRoutine);

  return { feature, lifecycle, agentRoutines, hasScheduledWork };
}
