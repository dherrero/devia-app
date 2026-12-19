import { randomUUID } from 'node:crypto';
import type { Routine, RoutineRun, RoutineRunStartedEvent, RoutineSaveInput } from '../../../../shared/domain/routine';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { FeatureContext } from '../../../shared/feature';
import type { RoutineStore } from '../domain/ports';
import { nextRunAfter, validateSchedule } from '../../../../shared/domain/routine-schedule';

export interface RoutinesIpcDeps {
  store: RoutineStore;
  scheduler: { runNow(id: string): Promise<{ ok: boolean; reason?: 'not_found' | 'busy' | 'disabled' }> };
  /** True when the workspace-relative project exists inside the workspace. */
  validateProject(project: string): boolean;
  specExists(project: string, specId: string): boolean;
  /** The renderer asked for the routines: it is up and listening, so scheduled runs may start. */
  onRendererContact?: () => void;
  /** Runs alive right now. */
  activeRuns?: () => RoutineRunStartedEvent[];
  now?: () => number;
  newId?: () => string;
}

export interface RoutinesHandlers {
  list(): Routine[];
  /** `opts.createdBy` is only ever passed by the main-process agent service, never by the renderer IPC. */
  save(input: RoutineSaveInput, opts?: { createdBy?: 'agent' }): Routine;
  remove(id: string): boolean;
  setEnabled(id: string, enabled: boolean): Routine | null;
  runNow(id: string): Promise<{ ok: boolean; reason?: 'not_found' | 'busy' | 'disabled' }>;
  runs(id: string): RoutineRun[];
  activeRuns(): RoutineRunStartedEvent[];
}

/** Handlers are plain functions so they are testable without Electron; they throw readable errors. */
export function createRoutinesHandlers(deps: RoutinesIpcDeps): RoutinesHandlers {
  const now = deps.now ?? Date.now;
  const newId = deps.newId ?? randomUUID;
  const find = (id: string): Routine | undefined => deps.store.listRoutines().find((r) => r.id === id);

  return {
    list: () => {
      deps.onRendererContact?.();
      return deps.store.listRoutines();
    },

    save(input, opts) {
      const name = input.name?.trim() ?? '';
      if (!name) throw new Error('The routine needs a name.');
      if (!deps.validateProject(input.project)) throw new Error(`Unknown project: ${input.project}`);
      const check = validateSchedule(input.schedule);
      if (!check.ok) throw new Error(`Invalid schedule: ${check.reason}`);
      if (input.action.kind === 'prompt') {
        if (!input.action.text.trim()) throw new Error('The prompt cannot be empty.');
      } else if (!deps.specExists(input.project, input.action.specId)) {
        throw new Error(`The spec ${input.action.specId} does not exist in this project.`);
      }

      if (input.openPr === true && input.isolate !== true) {
        throw new Error('Opening a pull request needs the worktree option.');
      }

      const existing = input.id ? find(input.id) : undefined;
      if (input.id && !existing) throw new Error(`Unknown routine: ${input.id}`);

      const at = now();
      const nextRunAt = input.enabled ? nextRunAfter(input.schedule, at) : null;
      if (input.enabled && nextRunAt === null) throw new Error('The schedule has no future run (is the date in the past?).');

      const routine: Routine = {
        id: existing?.id ?? newId(),
        name,
        project: input.project,
        schedule: input.schedule,
        action: input.action,
        ...(input.agentId ? { agentId: input.agentId } : {}),
        // Stored only when asked for: absent keeps meaning "the project checkout" for older routines.
        ...(input.isolate === true ? { isolate: true } : {}),
        ...(input.isolate === true && input.openPr === true ? { openPr: true } : {}),
        // An existing routine keeps its origin; only the agent service can stamp a new one.
        ...((existing ? existing.createdBy : opts?.createdBy) === 'agent' ? { createdBy: 'agent' as const } : {}),
        enabled: input.enabled,
        createdAt: existing?.createdAt ?? at,
        nextRunAt,
        ...(existing?.lastRunAt !== undefined ? { lastRunAt: existing.lastRunAt } : {}),
      };
      deps.store.saveRoutine(routine);
      return routine;
    },

    remove(id) {
      if (!find(id)) return false;
      deps.store.deleteRoutine(id);
      return true;
    },

    setEnabled(id, enabled) {
      const routine = find(id);
      if (!routine) return null;
      const next = enabled ? nextRunAfter(routine.schedule, now()) : null;
      if (enabled && next === null) throw new Error('The schedule has no future run (is the date in the past?).');
      const updated: Routine = { ...routine, enabled, nextRunAt: next };
      deps.store.saveRoutine(updated);
      return updated;
    },

    runNow: (id) => deps.scheduler.runNow(id),

    runs: (id) => deps.store.listRuns(id),

    activeRuns: () => deps.activeRuns?.() ?? [],
  };
}

export function registerRoutinesIpc(ctx: FeatureContext, handlers: RoutinesHandlers): void {
  ctx.ipc.handle(IPC.routinesList, () => handlers.list());
  ctx.ipc.handle(IPC.routinesSave, (_e, input: RoutineSaveInput) => handlers.save(input));
  ctx.ipc.handle(IPC.routinesDelete, (_e, id: string) => handlers.remove(id));
  ctx.ipc.handle(IPC.routinesSetEnabled, (_e, id: string, enabled: boolean) =>
    handlers.setEnabled(id, enabled === true),
  );
  ctx.ipc.handle(IPC.routinesRunNow, (_e, id: string) => handlers.runNow(id));
  ctx.ipc.handle(IPC.routinesRuns, (_e, id: string) => handlers.runs(id));
  ctx.ipc.handle(IPC.routinesActiveRuns, () => handlers.activeRuns());
}
