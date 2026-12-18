import type { RoutineProjectLifecycle } from '../../../shared/ports';
import type { RoutineStore } from '../domain/ports';

/**
 * Routines follow their project: a move/rename rewrites the path, a trash deletes
 * the routines and their runs (like the kanban purger does with the board).
 * `onChange` is told only when something actually changed.
 */
export function createRoutineLifecycle(
  store: () => RoutineStore,
  onChange: () => void,
): RoutineProjectLifecycle {
  return {
    projectTrashed(rel) {
      if (store().deleteProject(rel) > 0) onChange();
    },
    projectMoved(from, to) {
      if (store().renameProject(from, to) > 0) onChange();
    },
  };
}
