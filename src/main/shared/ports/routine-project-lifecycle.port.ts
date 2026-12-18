/**
 * Told by the workspace when a project (or folder) is moved, renamed or trashed,
 * so the routines (S-86) that belong to it follow it or go away with it.
 *
 * Implemented by the routines feature and consumed by the workspace use cases.
 * Kept here so workspace never imports from inside `src/main/features/routines/`
 * (feature isolation). Both arguments are workspace-relative paths, and a folder
 * stands for everything under it (`rel` and `rel/…`).
 */
export interface RoutineProjectLifecycle {
  /** The project folder (and everything under it) is gone: drop its routines and runs. */
  projectTrashed(rel: string): void;
  /** `from` and every descendant (`from/…`) now live under `to`. */
  projectMoved(from: string, to: string): void;
}
