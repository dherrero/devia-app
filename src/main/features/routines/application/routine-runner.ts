import { randomUUID } from 'node:crypto';
import {
  MAX_RUN_MS,
  MAX_TURNS,
  type Routine,
  type RoutineRun,
  type RoutineRunEndedEvent,
  type RoutineRunStartedEvent,
  type RoutineRunStatus,
  type RoutineTrigger,
  routineRunKey,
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
import type { RoutineSessions, RoutineWorktrees } from '../../../shared/ports';
import type { RoutineStore } from '../domain/ports';
import type { RoutineExecutor } from './routine-scheduler';

/**
 * The slice of RunGateway (+ registry and session store) a routine run needs.
 * Every run lives under its OWN identity (`runKey`) and a fresh `sessionId`, so
 * it never reads, resets or waits for the project's own session.
 */
export interface RoutineRunPort {
  submit(
    project: string,
    text: string,
    opts: {
      mode: 'apply-yolo';
      origin: 'remote';
      runKey: string;
      sessionId: string;
      isolate?: boolean;
      agentIdOverride?: string;
    },
  ): SendInstructionResult;
  /** Stops only this run. */
  stop(runKey: string): boolean;
  subscribe(listener: (event: RunGatewayEvent) => void): () => void;
  /** Drops the run's registry record once it ended (else one record per run piles up in state.json). */
  release(runKey: string): void;
}

/** Tells the renderer when a run begins and ends (it builds and saves the run's chat). */
export interface RoutineRunEvents {
  started(e: RoutineRunStartedEvent): void;
  ended(e: RoutineRunEndedEvent): void;
}

export interface RoutineRunnerDeps {
  store: RoutineStore;
  board: BoardPort;
  gateway: RoutineRunPort;
  sessions: RoutineSessions;
  /** Needed only by routines with `isolate: true`; without it such a routine cannot start. */
  worktrees?: RoutineWorktrees;
  events?: RoutineRunEvents;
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
  private readonly liveRuns = new Map<string, RoutineRunStartedEvent>();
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

  /** Runs alive right now, for a renderer that (re)loaded after they started. */
  activeRuns(): RoutineRunStartedEvent[] {
    return [...this.liveRuns.values()];
  }

  start(routine: Routine, trigger: RoutineTrigger): Promise<void> {
    const { store, board, gateway, sessions } = this.deps;
    const startedAt = this.now();
    const runId = this.newId();
    const runKey = routineRunKey(routine.id, runId);
    const sessionId = sessions.newSessionId();
    const run: RoutineRun = {
      id: runId,
      routineId: routine.id,
      trigger,
      startedAt,
      status: 'running',
      turns: 0,
      sessionId,
    };
    const end = (status: RoutineRunStatus, note?: string): Promise<void> => {
      store.saveRun({ ...run, status, endedAt: this.now(), ...(note ? { note } : {}) });
      return Promise.resolve();
    };

    // The only refusal: this very routine is still running. The user working in the
    // project, or another routine, never blocks a run: each has its own identity.
    if (this.activeRoutines.has(routine.id)) return end('skipped', 'busy');

    const action = routine.action;
    let first: ReturnType<typeof validateStart> | null = null;
    if (action.kind === 'kanban') {
      first = validateStart(board.listSpecTasks(routine.project, action.specId));
      if (!first.ok) return end('failed', first.reason);
    }

    // An isolated routine gets its worktree BEFORE anything else exists for the run, so a failure
    // here leaves no session, no events and no registry record behind. It never falls back to
    // the project checkout: isolation was the point.
    let worktree: { workdir: string; branch: string } | null = null;
    if (routine.isolate === true) {
      const prepared = this.deps.worktrees?.prepare(routine.project, sessionId) ?? {
        ok: false as const,
        reason: 'Worktrees are not available.',
      };
      if (!prepared.ok) return end('failed', prepared.reason);
      worktree = { workdir: prepared.workdir, branch: prepared.branch };
    }

    this.activeRoutines.add(routine.id);
    // Listed (empty, tagged) from the first moment; the renderer fills it as the run streams.
    sessions.register(routine.project, sessionId, { id: routine.id, name: routine.name, runId });
    store.saveRun(run);
    // BEFORE the first submit: the renderer must be listening before the first stream line.
    const started: RoutineRunStartedEvent = {
      runKey,
      routineId: routine.id,
      routineName: routine.name,
      project: routine.project,
      sessionId,
      runId,
      trigger,
      ...(worktree && { workdir: worktree.workdir, worktreeBranch: worktree.branch }),
    };
    this.liveRuns.set(runKey, started);
    this.deps.events?.started(started);

    return new Promise<void>((resolve) => {
      let unsubscribe: () => void = () => undefined;
      let timer: unknown = null;
      let closed = false;

      const release = (): void => {
        this.activeRoutines.delete(routine.id);
        unsubscribe();
        if (timer !== null) this.clearTimeoutFn(timer);
        gateway.release(runKey);
      };
      const finish = (status: RoutineRunStatus, note?: string): void => {
        if (closed) return;
        closed = true;
        release();
        // After the run: an untouched worktree goes away, one with work is kept and named.
        let finalNote = note;
        if (worktree) {
          const done = this.deps.worktrees?.finish(routine.project, sessionId, { routineName: routine.name, at: startedAt });
          if (done?.kept) {
            run.branch = done.branch;
            const extra = done.uncommitted
              ? `Branch ${done.branch} kept with UNCOMMITTED changes: they can be lost when Devia restarts.`
              : `Branch ${done.branch} kept with the run's work.`;
            finalNote = finalNote ? `${finalNote} · ${extra}` : extra;
          }
        }
        void end(status, finalNote);
        this.liveRuns.delete(runKey);
        this.deps.events?.ended({ runKey, routineId: routine.id, project: routine.project, sessionId, status });
        resolve();
      };
      const submitTurn = (text: string): void => {
        run.turns += 1;
        store.saveRun({ ...run });
        try {
          const res = gateway.submit(routine.project, text, {
            mode: 'apply-yolo',
            origin: 'remote',
            runKey,
            sessionId,
            ...(worktree ? { isolate: true } : {}),
            ...(routine.agentId ? { agentIdOverride: routine.agentId } : {}),
          });
          if (res.queued) finish('failed', 'The instruction was queued instead of run.');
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
          gateway.stop(runKey);
          finish('incomplete', `Turn limit reached (${MAX_TURNS}).`);
        } else if (this.now() - startedAt >= MAX_RUN_MS) {
          gateway.stop(runKey);
          finish('incomplete', 'Time limit reached.');
        } else {
          submitTurn(CONTINUE_PROMPT);
        }
      };

      unsubscribe = gateway.subscribe((event) => {
        if (event.type === 'end' && event.project === runKey) onEnd(event);
      });
      timer = this.setTimeoutFn(() => {
        gateway.stop(runKey);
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
