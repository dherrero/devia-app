import type { KanbanColumn } from '../../../../shared/domain/kanban';

/** What the cycle needs to know about a task; the adapter maps the real board to this. */
export interface CycleTask {
  id: string;
  title: string;
  body: string;
  column: KanbanColumn;
}

export interface BoardPort {
  /** Tasks of one spec, in creation order (the first one carries the general context). */
  listSpecTasks(project: string, specId: string): CycleTask[];
  moveTask(project: string, taskId: string, column: 'backlog' | 'todo'): void;
}

export type CycleCheck = { ok: true; first: CycleTask } | { ok: false; reason: string };

/** A run may start only from the canonical shape: first task `todo`, the rest `backlog`. */
export function validateStart(tasks: CycleTask[]): CycleCheck {
  const first = tasks[0];
  if (!first) return { ok: false, reason: 'The spec has no tasks.' };
  if (first.column !== 'todo') {
    return {
      ok: false,
      reason: `The first task (${first.id}) must be in "todo" to start, but it is in "${first.column}".`,
    };
  }
  const stray = tasks.slice(1).find((t) => t.column !== 'backlog');
  if (stray) {
    return {
      ok: false,
      reason: `Every task but the first must be in "backlog" to start; ${stray.id} is in "${stray.column}".`,
    };
  }
  return { ok: true, first };
}

export type BoardState = 'open' | 'waiting' | 'finished';

/**
 * `waiting`: something is blocked (usually a question for the user), so the run
 * must stop without touching the board. `open`: there is still work to do.
 */
export function boardState(tasks: CycleTask[]): BoardState {
  if (tasks.some((t) => t.column === 'blocked')) return 'waiting';
  if (tasks.some((t) => t.column !== 'done')) return 'open';
  return 'finished';
}

/** Recurring routines: finished tasks back to backlog, the first one ready in todo. */
export function resetCycle(board: BoardPort, project: string, specId: string): void {
  const tasks = board.listSpecTasks(project, specId);
  const first = tasks[0];
  if (!first) return;
  for (const t of tasks) {
    if (t.column !== 'backlog' && t.id !== first.id) board.moveTask(project, t.id, 'backlog');
  }
  board.moveTask(project, first.id, 'todo');
}

export function buildKickoffPrompt(first: CycleTask, specId: string): string {
  return [
    `Trabaja el spec ${specId} del kanban empezando por la tarea ${first.id} (“${first.title}”), que contiene el contexto general de lo que hay que hacer.`,
    'Sigue el kanban con normalidad (mueve las tareas, comenta el progreso y ciérralas al terminar) hasta completar todas las tareas del spec.',
    'No hay nadie delante: no hagas preguntas salvo que sea imprescindible.',
  ].join('\n');
}

export const CONTINUE_PROMPT = 'Continúa con las tareas pendientes del kanban hasta completar todas las del spec.';
