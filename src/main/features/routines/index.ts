import * as path from 'node:path';
import type { Feature, FeatureContext } from '../../shared/feature';
import type { RoutineProjectLifecycle, RoutineSessions, RoutineWorktrees } from '../../shared/ports';
import type { Routine, RoutineRun } from '../../../shared/domain/routine';
import type { KanbanColumn, KanbanTask } from '../../../shared/domain/kanban';
import type { BoardPort, CycleTask } from './domain/board-cycle';
import type { RoutineGit } from './domain/git-ports';
import type { RoutineStore } from './domain/ports';
import { FsRoutineStore } from './infrastructure/fs-routine-store';
import { RoutineRunner, type RoutineRunPort } from './application/routine-runner';
import { RoutineScheduler } from './application/routine-scheduler';
import { createRoutineLifecycle } from './application/project-lifecycle';
import { createRoutinesHandlers, registerRoutinesIpc } from './ipc/routines.ipc';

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
}

export function buildRoutinesFeature(deps: RoutinesDeps): RoutinesBuilt {
  let scheduler: RoutineScheduler | null = null;
  let notify: () => void = () => undefined; // bound in register(), when the window plumbing exists
  let store: RoutineStore | null = null;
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
      notify = (): void => ctx.send('routines:changed', { at: Date.now() });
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
          started: (e) => ctx.send('routines:run-started', e),
          ended: (e) => ctx.send('routines:run-ended', e),
        },
      });
      scheduler = new RoutineScheduler({ store, executor: runner });
      const sched = scheduler;
      registerRoutinesIpc(
        ctx,
        createRoutinesHandlers({
          store,
          scheduler,
          validateProject: deps.validateProject,
          specExists: (project, specId) => deps.board.specs(project).some((s) => s.id === specId),
          onRendererContact: () => sched.markRendererReady(),
          activeRuns: () => runner.activeRuns(),
        }),
      );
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

  return { feature, lifecycle };
}
