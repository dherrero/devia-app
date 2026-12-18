import { randomUUID } from 'node:crypto';
import {
  MAX_RUN_MS,
  MAX_TURNS,
  type Routine,
  type RoutineRun,
  type RoutineRunStatus,
  type RoutineTrigger,
} from '../../../../shared/domain/routine';
import type { SendInstructionResult } from '../../../../shared/domain/queue';
import type { RunGatewayEvent } from '../../../shared/run-gateway';
import {
  CONTINUE_PROMPT,
  boardState,
  buildKickoffPrompt,
  resetCycle,
  validateStart,
  type BoardPort,
} from '../domain/board-cycle';
import type { RoutineStore } from '../domain/ports';
import type { RoutineExecutor } from './routine-scheduler';

/** The slice of RunGateway (+ ProjectRegistry) a routine run needs. */
export interface RoutineRunPort {
  resetSession(project: string): boolean;
  submit(
    project: string,
    text: string,
    opts: { mode: 'apply-yolo'; origin: 'remote'; agentIdOverride?: string },
  ): SendInstructionResult;
  isRunning(project: string): boolean;
  stop(project: string): boolean;
  subscribe(listener: (event: RunGatewayEvent) => void): () => void;
}

export interface RoutineRunnerDeps {
  store: RoutineStore;
  board: BoardPort;
  gateway: RoutineRunPort;
  now?: () => number;
  newId?: () => string;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

/**
 * Runs one routine: a fresh session, always yolo, turn after turn until the
 * work is done (prompt: one turn; kanban: until the board has no open task).
 * Only a `completed` kanban run of a recurring routine resets the board.
 */
export class RoutineRunner implements RoutineExecutor {
  private readonly activeRoutines = new Set<string>();
  private readonly activeProjects = new Set<string>();
  private readonly now: () => number;
  private readonly newId: () => string;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;

  constructor(private readonly deps: RoutineRunnerDeps) {
    this.now = deps.now ?? Date.now;
    this.newId = deps.newId ?? randomUUID;
    this.setTimeoutFn = deps.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimeoutFn = deps.clearTimeoutFn ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  }

  isBusy(routineId: string): boolean {
    return this.activeRoutines.has(routineId);
  }

  start(routine: Routine, trigger: RoutineTrigger): Promise<void> {
    const { store, board, gateway } = this.deps;
    const startedAt = this.now();
    const run: RoutineRun = {
      id: this.newId(),
      routineId: routine.id,
      trigger,
      startedAt,
      status: 'running',
      turns: 0,
    };
    const end = (status: RoutineRunStatus, note?: string): Promise<void> => {
      store.saveRun({ ...run, status, endedAt: this.now(), ...(note ? { note } : {}) });
      return Promise.resolve();
    };

    if (
      this.activeRoutines.has(routine.id) ||
      this.activeProjects.has(routine.project) ||
      gateway.isRunning(routine.project)
    ) {
      return end('skipped', 'project-busy');
    }

    const action = routine.action;
    let first: ReturnType<typeof validateStart> | null = null;
    if (action.kind === 'kanban') {
      first = validateStart(board.listSpecTasks(routine.project, action.specId));
      if (!first.ok) return end('failed', first.reason);
    }

    this.activeRoutines.add(routine.id);
    this.activeProjects.add(routine.project);
    gateway.resetSession(routine.project);
    store.saveRun(run);

    return new Promise<void>((resolve) => {
      let unsubscribe: () => void = () => undefined;
      let timer: unknown = null;
      let closed = false;

      const release = (): void => {
        this.activeRoutines.delete(routine.id);
        this.activeProjects.delete(routine.project);
        unsubscribe();
        if (timer !== null) this.clearTimeoutFn(timer);
      };
      const finish = (status: RoutineRunStatus, note?: string): void => {
        if (closed) return;
        closed = true;
        release();
        void end(status, note);
        resolve();
      };
      const submitTurn = (text: string): void => {
        run.turns += 1;
        store.saveRun({ ...run });
        try {
          const res = gateway.submit(routine.project, text, {
            mode: 'apply-yolo',
            origin: 'remote',
            ...(routine.agentId ? { agentIdOverride: routine.agentId } : {}),
          });
          if (res.queued) finish('failed', 'The project was busy; the instruction was queued instead of run.');
        } catch (error) {
          finish('failed', error instanceof Error ? error.message : String(error));
        }
      };
      const stopped = (): boolean => {
        const current = store.listRoutines().find((r) => r.id === routine.id);
        return !current || !current.enabled;
      };

      const onEnd = (e: Extract<RunGatewayEvent, { type: 'end' }>): void => {
        if (e.error || e.code !== 0) {
          finish('failed', e.error ?? (e.code === null ? 'The run was cancelled.' : `The agent exited with code ${e.code}.`));
          return;
        }
        if (action.kind === 'prompt') {
          finish('completed');
          return;
        }
        const state = boardState(board.listSpecTasks(routine.project, action.specId));
        if (state === 'finished') {
          if (routine.schedule.kind !== 'once') resetCycle(board, routine.project, action.specId);
          finish('completed');
        } else if (state === 'waiting') {
          // A task waits for the user: stop looping, leave the board and its card as they are.
          finish('waiting', 'A task is blocked waiting for an answer.');
        } else if (stopped()) {
          finish('incomplete', 'The routine was paused or deleted during the run.');
        } else if (run.turns >= MAX_TURNS) {
          gateway.stop(routine.project);
          finish('incomplete', `Turn limit reached (${MAX_TURNS}).`);
        } else if (this.now() - startedAt >= MAX_RUN_MS) {
          gateway.stop(routine.project);
          finish('incomplete', 'Time limit reached.');
        } else {
          submitTurn(CONTINUE_PROMPT);
        }
      };

      unsubscribe = gateway.subscribe((event) => {
        if (event.type === 'end' && event.project === routine.project) onEnd(event);
      });
      timer = this.setTimeoutFn(() => {
        gateway.stop(routine.project);
        finish('incomplete', 'Time limit reached.');
      }, MAX_RUN_MS);

      const text =
        action.kind === 'prompt'
          ? action.text
          : buildKickoffPrompt((first as { ok: true; first: Parameters<typeof buildKickoffPrompt>[0] }).first, action.specId);
      submitTurn(text);
    });
  }
}
