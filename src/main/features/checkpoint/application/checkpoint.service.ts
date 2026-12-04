import {
  buildCheckpointBrief,
  decideCheckpoint,
  type CheckpointBoundary,
  type CheckpointSettings,
} from '../../../../shared/domain/checkpoint';
import type { ActiveContextReader, BoardTransition, CheckpointMemoryWriter } from '../../../shared/ports';

export interface CheckpointSuggestion {
  checkpointId: string;
  project: string;
  boundary: CheckpointBoundary;
  contextPercent: number | null;
  specId: string;
  taskId?: string;
  /** What was saved in memory; the fresh session starts from it. */
  brief: string;
}

export interface CheckpointServiceDeps {
  /** Read on every call, so a change in Settings applies at once. */
  settings: () => CheckpointSettings;
  context: ActiveContextReader;
  memory: CheckpointMemoryWriter;
  newId: () => string;
}

/** A drop of this many points means the session was compacted or replaced: the nag margin starts over. */
const RESET_DROP_POINTS = 15;

/**
 * Decides, at the kanban's natural boundaries, whether to suggest a clean cut
 * (S-70), saves the checkpoint only when it does, and tells whoever listens.
 * The state is in memory: after a restart the first boundary may suggest again,
 * which is harmless.
 */
export class CheckpointService {
  private readonly lastSuggested = new Map<string, number>();
  private readonly listeners: Array<(s: CheckpointSuggestion) => void> = [];

  constructor(private readonly deps: CheckpointServiceDeps) {}

  onSuggested(listener: (s: CheckpointSuggestion) => void): void {
    this.listeners.push(listener);
  }

  taskClosed(t: BoardTransition): CheckpointSuggestion | null {
    const boundary: CheckpointBoundary = t.specDone ? 'spec_done' : 'task_closed';
    const percent = this.deps.context.contextPercent(t.project);
    const last = this.lastFor(t.project, percent);
    const decision = decideCheckpoint({
      boundary,
      contextPercent: percent,
      settings: this.deps.settings(),
      lastSuggestedPercent: last,
    });
    if (!decision.suggest) return null;

    const { branch, head } = this.deps.context.branchAndHead(t.projectAbs);
    const brief = buildCheckpointBrief({
      specId: t.specId,
      specTitle: t.specTitle,
      boundary,
      closedTaskId: t.taskId,
      openTasks: t.openTasks,
      ...(branch !== undefined && { branch }),
      ...(head !== undefined && { head }),
      contextPercent: percent,
    });
    try {
      this.deps.memory.save(t.projectAbs, brief);
    } catch {
      /* the suggestion matters more than the note */
    }
    if (boundary === 'spec_done') this.lastSuggested.delete(t.project);
    else if (percent !== null) this.lastSuggested.set(t.project, percent);

    const suggestion: CheckpointSuggestion = {
      checkpointId: this.deps.newId(),
      project: t.project,
      boundary,
      contextPercent: percent,
      specId: t.specId,
      taskId: t.taskId,
      brief,
    };
    for (const listener of this.listeners) {
      try {
        listener(suggestion);
      } catch {
        /* one broken listener must not hide the suggestion from the others */
      }
    }
    return suggestion;
  }

  /** The plan-approval question: no memory write and no event, the card just asks. */
  decideForPlan(project: string): { suggest: boolean; contextPercent: number | null } {
    const percent = this.deps.context.contextPercent(project);
    const decision = decideCheckpoint({
      boundary: 'plan_approved',
      contextPercent: percent,
      settings: this.deps.settings(),
      lastSuggestedPercent: this.lastFor(project, percent),
    });
    return { suggest: decision.suggest, contextPercent: percent };
  }

  private lastFor(project: string, percent: number | null): number | null {
    const last = this.lastSuggested.get(project);
    if (last === undefined) return null;
    if (percent !== null && percent <= last - RESET_DROP_POINTS) {
      this.lastSuggested.delete(project);
      return null;
    }
    return last;
  }
}
