/**
 * Ports of the checkpoint feature (S-70). They let `sdd` report a closed task
 * and let the feature read the context and write memory without importing any
 * of those features.
 */

export interface BoardTransition {
  /** The project's base checkout (kanban and memory identity). */
  projectAbs: string;
  /** The workspace-relative project name the renderer and the runs use. */
  project: string;
  specId: string;
  specTitle: string;
  taskId: string;
  /** True when no task of the spec is left open after this one. */
  specDone: boolean;
  openTasks: Array<{ id: string; title: string; column: string }>;
}

/** Called by `sdd` when it observes a task becoming done. */
export interface BoardTransitionSink {
  taskClosed(transition: BoardTransition): void;
}

export interface ActiveContextReader {
  /** Context fill of the project's active session, 0..100, or null when the agent does not report it. */
  contextPercent(project: string): number | null;
  branchAndHead(projectAbs: string): { branch?: string; head?: string };
}

export interface CheckpointMemoryWriter {
  /** Stores the brief as a memory entry of the project. Returns false when it could not. */
  save(projectAbs: string, brief: string): boolean;
}
