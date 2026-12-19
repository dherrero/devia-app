import { describe, expect, it } from 'vitest';
import {
  CONTINUE_PROMPT,
  boardState,
  buildKickoffPrompt,
  resetCycle,
  validateStart,
  type BoardPort,
  type CycleTask,
} from './board-cycle';

const t = (id: string, column: CycleTask['column']): CycleTask => ({
  id,
  title: `title ${id}`,
  body: `body ${id}`,
  column,
});

class FakeBoard implements BoardPort {
  moves: Array<[string, string]> = [];
  constructor(public tasks: Record<string, CycleTask[]>) {}
  listSpecTasks(_project: string, specId: string): CycleTask[] {
    return this.tasks[specId] ?? [];
  }
  moveTask(_project: string, taskId: string, column: 'backlog' | 'todo'): void {
    this.moves.push([taskId, column]);
    for (const list of Object.values(this.tasks)) {
      const task = list.find((x) => x.id === taskId);
      if (task) task.column = column;
    }
  }
}

describe('validateStart', () => {
  it('accepts [todo, backlog, backlog] and returns the first task', () => {
    const r = validateStart([t('T-1', 'todo'), t('T-2', 'backlog'), t('T-3', 'backlog')]);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.first.id).toBe('T-1');
  });

  it.each([
    ['two todo', [t('T-1', 'todo'), t('T-2', 'todo')]],
    ['no todo', [t('T-1', 'backlog'), t('T-2', 'backlog')]],
    ['a done task', [t('T-1', 'done'), t('T-2', 'backlog')]],
    ['todo is not the first', [t('T-1', 'backlog'), t('T-2', 'todo')]],
    ['empty spec', []],
    ['blocked task', [t('T-1', 'todo'), t('T-2', 'blocked')]],
  ])('rejects %s with a readable reason', (_n, tasks) => {
    const r = validateStart(tasks);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.length).toBeGreaterThan(5);
  });
});

describe('boardState', () => {
  it('finished when every task is done', () => {
    expect(boardState([t('a', 'done'), t('b', 'done')])).toBe('finished');
  });
  it('open with a todo or in_progress task', () => {
    expect(boardState([t('a', 'done'), t('b', 'todo')])).toBe('open');
    expect(boardState([t('a', 'in_progress'), t('b', 'backlog')])).toBe('open');
  });
  it('waiting when anything is blocked, even if another is todo', () => {
    expect(boardState([t('a', 'blocked'), t('b', 'todo')])).toBe('waiting');
  });
  it('open when only backlog remains (the agent has not pulled the next task yet)', () => {
    expect(boardState([t('a', 'done'), t('b', 'backlog')])).toBe('open');
  });
});

describe('resetCycle', () => {
  it('sends done tasks to backlog and the first to todo', () => {
    const board = new FakeBoard({ 'S-1': [t('T-1', 'done'), t('T-2', 'done'), t('T-3', 'done')] });
    resetCycle(board, '/p', 'S-1');
    expect(board.tasks['S-1']!.map((x) => x.column)).toEqual(['todo', 'backlog', 'backlog']);
  });

  it('never touches tasks of other specs', () => {
    const board = new FakeBoard({
      'S-1': [t('T-1', 'done'), t('T-2', 'done')],
      'S-2': [t('T-9', 'done')],
    });
    resetCycle(board, '/p', 'S-1');
    expect(board.tasks['S-2']![0]!.column).toBe('done');
    expect(board.moves.every(([id]) => id !== 'T-9')).toBe(true);
  });
});

describe('prompts', () => {
  it('kickoff names the spec and the first task', () => {
    const p = buildKickoffPrompt(t('T-1', 'todo'), 'S-7');
    expect(p).toContain('S-7');
    expect(p).toContain('T-1');
  });
  it('continue prompt is non-empty', () => {
    expect(CONTINUE_PROMPT.length).toBeGreaterThan(5);
  });
});
