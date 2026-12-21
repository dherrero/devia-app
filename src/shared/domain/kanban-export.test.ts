import { describe, expect, it } from 'vitest';

import { buildKanbanExport, parseKanbanExport } from './kanban-export';
import type { KanbanBoard, KanbanSpec, KanbanTask } from './kanban';

function spec(n: number, over: Partial<KanbanSpec> = {}): KanbanSpec {
  return { id: `S-${n}`, uuid: `us-${n}`, title: `spec ${n}`, description: 'd', createdAt: 1, updatedAt: 2, ...over };
}

function task(n: number, specN: number, over: Partial<KanbanTask> = {}): KanbanTask {
  return {
    id: `T-${n}`,
    uuid: `ut-${n}`,
    specId: `S-${specN}`,
    title: `task ${n}`,
    body: 'b',
    column: 'todo',
    dependsOn: [],
    sortIndex: n,
    linkedCommits: [],
    thread: [],
    subagentLog: [],
    createdAt: 1,
    updatedAt: 2,
    ...over,
  };
}

function board(specs: KanbanSpec[], tasks: KanbanTask[]): KanbanBoard {
  return { version: 1, projectPath: '/proj/demo', specs, tasks, nextSpecSeq: 9, nextTaskSeq: 9 };
}

describe('buildKanbanExport', () => {
  it('exports the whole board keyed by uuid, without local S-n/T-n ids', () => {
    const b = board([spec(1), spec(2)], [task(1, 1), task(2, 2, { dependsOn: ['T-1'] })]);
    const { file, droppedDependencies } = buildKanbanExport(b, { now: 99 });
    expect(file.format).toBe('devia-kanban-export');
    expect(file.version).toBe(1);
    expect(file.exportedAt).toBe(99);
    expect(file.sourceProject).toBe('demo');
    expect(file.specs).toHaveLength(2);
    expect(file.tasks).toHaveLength(2);
    expect(droppedDependencies).toBe(0);
    const t2 = file.tasks.find((t) => t.uuid === 'ut-2')!;
    expect(t2.specUuid).toBe('us-2');
    expect(t2.dependsOn).toEqual(['ut-1']);
    expect(JSON.stringify(file.specs)).not.toContain('"id"');
    expect(JSON.stringify(file.tasks)).not.toContain('"specId"');
  });

  it('exports only the selected specs and drops dependencies pointing outside', () => {
    const b = board([spec(1), spec(2)], [task(1, 1), task(2, 2, { dependsOn: ['T-1'] })]);
    const { file, droppedDependencies } = buildKanbanExport(b, { specIds: ['S-2'] });
    expect(file.specs.map((s) => s.uuid)).toEqual(['us-2']);
    expect(file.tasks.map((t) => t.uuid)).toEqual(['ut-2']);
    expect(file.tasks[0]!.dependsOn).toEqual([]);
    expect(droppedDependencies).toBe(1);
  });

  it('un-blocks a task whose only dependency block was dropped', () => {
    const blocked = task(2, 2, {
      column: 'blocked',
      previousColumn: 'todo',
      blockReason: 'dependency',
      blockTarget: 'T-1',
      dependsOn: ['T-1'],
    });
    const { file } = buildKanbanExport(board([spec(1), spec(2)], [task(1, 1), blocked]), { specIds: ['S-2'] });
    const t = file.tasks[0]!;
    expect(t.column).toBe('todo');
    expect(t.blockReason).toBeUndefined();
    expect(t.blockTarget).toBeUndefined();
  });

  it('translates a dependency blockTarget to the uuid and leaves user-question targets alone', () => {
    const dep = task(2, 1, { column: 'blocked', blockReason: 'dependency', blockTarget: 'T-1', dependsOn: ['T-1'] });
    const user = task(3, 1, { column: 'blocked', blockReason: 'user', blockTarget: 'Which db?' });
    const { file } = buildKanbanExport(board([spec(1)], [task(1, 1), dep, user]));
    expect(file.tasks.find((t) => t.uuid === 'ut-2')!.blockTarget).toBe('ut-1');
    expect(file.tasks.find((t) => t.uuid === 'ut-3')!.blockTarget).toBe('Which db?');
  });

  it('keeps archivedAt, thread, subagent log and commits', () => {
    const t = task(1, 1, {
      closingCommit: 'abc',
      linkedCommits: ['abc', 'def'],
      thread: [{ id: 'm', uuid: 'um', author: 'user', body: 'hi', createdAt: 3, read: true }],
      subagentLog: [{ id: 'a', uuid: 'ua', subagentName: 'rev', summary: 's', invokedAt: 4 }],
    });
    const { file } = buildKanbanExport(board([spec(1, { archivedAt: 7 })], [t]));
    expect(file.specs[0]!.archivedAt).toBe(7);
    expect(file.tasks[0]!.thread[0]!.uuid).toBe('um');
    expect(file.tasks[0]!.subagentLog[0]!.uuid).toBe('ua');
    expect(file.tasks[0]!.closingCommit).toBe('abc');
    expect(file.tasks[0]!.linkedCommits).toEqual(['abc', 'def']);
  });
});

describe('buildKanbanExport — dependency blocks after a partial selection (S-97 review)', () => {
  it('frees a task whose remaining dependencies are all done', () => {
    const done = task(2, 1, { column: 'done' });
    const a = task(1, 1, {
      column: 'blocked',
      previousColumn: 'todo',
      blockReason: 'dependency',
      blockTarget: 'T-3',
      dependsOn: ['T-2', 'T-3'],
    });
    const outside = task(3, 2);
    const { file } = buildKanbanExport(board([spec(1), spec(2)], [a, done, outside]), { specIds: ['S-1'] });
    const out = file.tasks.find((t) => t.uuid === 'ut-1')!;
    expect(out.column).toBe('todo');
    expect(out.blockReason).toBeUndefined();
    expect(out.blockTarget).toBeUndefined();
    expect(out.dependsOn).toEqual(['ut-2']);
  });

  it('keeps the block on a remaining dependency that is still open', () => {
    const open = task(2, 1, { column: 'in_progress' });
    const a = task(1, 1, {
      column: 'blocked',
      previousColumn: 'todo',
      blockReason: 'dependency',
      blockTarget: 'T-3',
      dependsOn: ['T-2', 'T-3'],
    });
    const { file } = buildKanbanExport(board([spec(1), spec(2)], [a, open, task(3, 2)]), { specIds: ['S-1'] });
    const out = file.tasks.find((t) => t.uuid === 'ut-1')!;
    expect(out.column).toBe('blocked');
    expect(out.blockTarget).toBe('ut-2');
  });
});

describe('parseKanbanExport — untrusted optional fields (S-97 review)', () => {
  const base = () => buildKanbanExport(board([spec(1)], [task(1, 1)])).file;
  const withTask = (over: Record<string, unknown>) => ({ ...base(), tasks: [{ ...base().tasks[0], ...over }] });
  const msg = { id: 'm', uuid: 'um', author: 'user', body: 'hi', createdAt: 3, read: true };

  it.each([
    ['previousColumn', { previousColumn: 'zzz' }],
    ['blockReason', { blockReason: 'nope' }],
    ['blockTarget', { blockTarget: 5 }],
    ['dueDate', { dueDate: 5 }],
    ['closingCommit', { closingCommit: 5 }],
    ['verificationStatus', { verificationStatus: 'maybe' }],
    ['linkedCommits items', { linkedCommits: [1] }],
    ['thread message without createdAt', { thread: [{ ...msg, createdAt: undefined }] }],
    ['thread message with a wrong author', { thread: [{ ...msg, author: 'root' }] }],
    ['subagent entry without name', { subagentLog: [{ id: 'a', uuid: 'ua', summary: 's', invokedAt: 1 }] }],
  ])('rejects a bad %s', (_name, over) => {
    expect(parseKanbanExport(withTask(over))).toEqual({ ok: false, error: 'malformed' });
  });

  it('rejects duplicated spec or task uuids inside the file', () => {
    const f = base();
    expect(parseKanbanExport({ ...f, specs: [f.specs[0], f.specs[0]] })).toEqual({ ok: false, error: 'malformed' });
    expect(parseKanbanExport({ ...f, tasks: [f.tasks[0], f.tasks[0]] })).toEqual({ ok: false, error: 'malformed' });
  });

  it('accepts a task with every optional field well formed', () => {
    const ok = withTask({
      previousColumn: 'todo',
      blockReason: 'user',
      blockTarget: 'q?',
      dueDate: '2026-01-01',
      closingCommit: 'abc',
      verificationStatus: 'verified',
      thread: [msg],
    });
    expect(parseKanbanExport(ok).ok).toBe(true);
  });
});

describe('parseKanbanExport', () => {
  const valid = () => buildKanbanExport(board([spec(1)], [task(1, 1)])).file;

  it('accepts a file that went through JSON', () => {
    const res = parseKanbanExport(JSON.parse(JSON.stringify(valid())));
    expect(res.ok).toBe(true);
  });

  it('rejects something that is not an export', () => {
    expect(parseKanbanExport({ hello: 1 })).toEqual({ ok: false, error: 'not_an_export' });
    expect(parseKanbanExport(null)).toEqual({ ok: false, error: 'not_an_export' });
  });

  it('rejects an unknown version', () => {
    expect(parseKanbanExport({ ...valid(), version: 2 })).toEqual({ ok: false, error: 'unsupported_version' });
  });

  it('rejects malformed content', () => {
    expect(parseKanbanExport({ ...valid(), tasks: 'x' })).toEqual({ ok: false, error: 'malformed' });
    const bad = { ...valid(), tasks: [{ ...valid().tasks[0], column: 'nope' }] };
    expect(parseKanbanExport(bad)).toEqual({ ok: false, error: 'malformed' });
    const noUuid = { ...valid(), specs: [{ ...valid().specs[0], uuid: '' }] };
    expect(parseKanbanExport(noUuid)).toEqual({ ok: false, error: 'malformed' });
  });
});
