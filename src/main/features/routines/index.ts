import * as path from 'node:path';
import type { Feature, FeatureContext } from '../../shared/feature';
import type { Routine, RoutineRun } from '../../../shared/domain/routine';
import type { KanbanColumn, KanbanTask } from '../../../shared/domain/kanban';
import type { BoardPort, CycleTask } from './domain/board-cycle';
import type { RoutineStore } from './domain/ports';
import { FsRoutineStore } from './infrastructure/fs-routine-store';
import { RoutineRunner, type RoutineRunPort } from './application/routine-runner';
import { RoutineScheduler } from './application/routine-scheduler';
import { createRoutinesHandlers, registerRoutinesIpc } from './ipc/routines.ipc';

export type { BoardPort, CycleTask } from './domain/board-cycle';
export type { RoutineRunPort } from './application/routine-runner';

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
}

export function buildRoutinesFeature(deps: RoutinesDeps): Feature {
  let scheduler: RoutineScheduler | null = null;

  return {
    id: 'routines',
    register(ctx: FeatureContext) {
      const notify = (): void => ctx.send('routines:changed', { at: Date.now() });
      const store = new NotifyingStore(
        new FsRoutineStore(path.join(deps.deviaDir(), 'routines.json')),
        notify,
      );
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
      const runner = new RoutineRunner({ store, board, gateway: deps.gateway });
      scheduler = new RoutineScheduler({ store, executor: runner });
      registerRoutinesIpc(
        ctx,
        createRoutinesHandlers({
          store,
          scheduler,
          validateProject: deps.validateProject,
          specExists: (project, specId) => deps.board.specs(project).some((s) => s.id === specId),
        }),
      );
    },
    /** Starts ticking once the window exists, so recovered runs can show their session. */
    onReady() {
      scheduler?.start();
    },
    onBeforeQuit() {
      scheduler?.stop();
    },
  };
}
