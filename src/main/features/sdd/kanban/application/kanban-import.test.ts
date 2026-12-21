import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { buildKanbanExport } from '../../../../../shared/domain/kanban-export';
import type { KanbanExportFile } from '../../../../../shared/domain/kanban-export';
import { KanbanStore } from '../infrastructure/kanban-store';
import { KanbanUseCase } from './kanban.use-case';
import { mergeKanbanExport } from './kanban-import';

function setup() {
  const deviaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-kimport-'));
  const store = new KanbanStore(() => deviaDir);
  const onChange = vi.fn();
  const uc = new KanbanUseCase(store, { onChange });
  return {
    store,
    uc,
    onChange,
    src: '/proj/source',
    dst: '/proj/target',
    cleanup: () => fs.rmSync(deviaDir, { recursive: true, force: true }),
  };
}

/** Export through JSON, exactly as a file on disk would arrive. */
function exported(store: KanbanStore, project: string, specIds?: string[]): KanbanExportFile {
  const board = store.load(project);
  const { file } = buildKanbanExport(board, specIds === undefined ? {} : { specIds });
  return JSON.parse(JSON.stringify(file)) as KanbanExportFile;
}

describe('mergeKanbanExport / KanbanUseCase.importExport (S-97)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  function seedSource() {
    const s1 = fx.uc.createSpec(fx.src, 'Spec uno', 'desc');
    const a = fx.uc.createTask(fx.src, s1.id, 'A', 'body a', [], { column: 'todo' });
    const b = fx.uc.createTask(fx.src, s1.id, 'B', 'body b', [a.id], { column: 'todo' });
    fx.uc.comment(fx.src, a.id, 'user', 'primer comentario');
    return { s1, a, b };
  }

  it('imports into an empty board: new local ids, uuids kept, references translated', () => {
    const { s1, a, b } = seedSource();
    const file = exported(fx.store, fx.src);
    const res = fx.uc.importExport(fx.dst, file);
    expect(res).toMatchObject({ ok: true });
    const board = fx.store.load(fx.dst);
    expect(board.specs).toHaveLength(1);
    expect(board.specs[0]!.id).toBe('S-1');
    expect(board.specs[0]!.uuid).toBe(s1.uuid);
    const ta = board.tasks.find((t) => t.uuid === a.uuid)!;
    const tb = board.tasks.find((t) => t.uuid === b.uuid)!;
    expect(ta.specId).toBe('S-1');
    expect(tb.dependsOn).toEqual([ta.id]);
    expect(tb.blockTarget).toBe(ta.id);
    expect(board.nextSpecSeq).toBe(2);
    expect(board.nextTaskSeq).toBe(3);
    expect(ta.thread.some((m) => m.body === 'primer comentario')).toBe(true);
    if (res.ok) {
      expect(res.summary.specs).toEqual({ created: 1, updated: 0, skipped: 0 });
      expect(res.summary.tasks).toEqual({ created: 2, updated: 0, skipped: 0 });
    }
  });

  it('re-importing the same file changes nothing and does not notify', () => {
    seedSource();
    const file = exported(fx.store, fx.src);
    fx.uc.importExport(fx.dst, file);
    const before = JSON.stringify(fx.store.load(fx.dst));
    fx.onChange.mockClear();
    const res = fx.uc.importExport(fx.dst, file);
    expect(JSON.stringify(fx.store.load(fx.dst))).toBe(before);
    expect(fx.onChange).not.toHaveBeenCalled();
    expect(res.ok && res.summary.specs).toEqual({ created: 0, updated: 0, skipped: 1 });
    expect(res.ok && res.summary.tasks).toEqual({ created: 0, updated: 0, skipped: 2 });
  });

  it('a newer file overwrites fields but keeps the local id', () => {
    const { a } = seedSource();
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    const file = exported(fx.store, fx.src);
    const t = file.tasks.find((x) => x.uuid === a.uuid)!;
    t.title = 'A renombrada';
    t.updatedAt += 1000;
    const res = fx.uc.importExport(fx.dst, file);
    const local = fx.store.load(fx.dst).tasks.find((x) => x.uuid === a.uuid)!;
    expect(local.title).toBe('A renombrada');
    expect(local.id).toBe('T-1');
    expect(res.ok && res.summary.tasks.updated).toBe(1);
  });

  it('an older file never overwrites newer local data', () => {
    const { a } = seedSource();
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    const file = exported(fx.store, fx.src);
    const t = file.tasks.find((x) => x.uuid === a.uuid)!;
    t.title = 'vieja';
    t.updatedAt -= 1000;
    fx.uc.importExport(fx.dst, file);
    expect(fx.store.load(fx.dst).tasks.find((x) => x.uuid === a.uuid)!.title).toBe('A');
  });

  it('threads are unioned by message uuid, without duplicates, ordered by createdAt', () => {
    const { a } = seedSource();
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    fx.uc.comment(fx.src, a.id, 'user', 'segundo comentario');
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    const bodies = fx.store.load(fx.dst).tasks.find((x) => x.uuid === a.uuid)!.thread.map((m) => m.body);
    expect(bodies.filter((x) => x === 'primer comentario')).toHaveLength(1);
    expect(bodies).toContain('segundo comentario');
    const times = fx.store.load(fx.dst).tasks.find((x) => x.uuid === a.uuid)!.thread.map((m) => m.createdAt);
    expect([...times].sort((p, q) => p - q)).toEqual(times);
  });

  it('a task joins the local spec that already has its spec uuid', () => {
    const { s1 } = seedSource();
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    const extra = fx.uc.createTask(fx.src, s1.id, 'C', '', [], { column: 'todo' });
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    const board = fx.store.load(fx.dst);
    expect(board.specs).toHaveLength(1);
    expect(board.tasks.find((t) => t.uuid === extra.uuid)!.specId).toBe('S-1');
  });

  it('keeps archivedAt on an imported archived spec', () => {
    const { s1 } = seedSource();
    fx.uc.archiveSpec(fx.src, s1.id, { force: true });
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    expect(fx.store.load(fx.dst).specs[0]!.archivedAt).toBeDefined();
    expect(fx.store.boardView(fx.dst).specs).toHaveLength(0);
  });

  it('a partial export imports without leaving the task blocked on a missing dependency', () => {
    const s1 = fx.uc.createSpec(fx.src, 'uno', '');
    const s2 = fx.uc.createSpec(fx.src, 'dos', '');
    const a = fx.uc.createTask(fx.src, s1.id, 'A', '', [], { column: 'todo' });
    fx.uc.createTask(fx.src, s2.id, 'B', '', [a.id], { column: 'todo' });
    const file = exported(fx.store, fx.src, [s2.id]);
    fx.uc.importExport(fx.dst, file);
    const t = fx.store.load(fx.dst).tasks[0]!;
    expect(t.dependsOn).toEqual([]);
    expect(t.column).toBe('todo');
    expect(t.blockReason).toBeUndefined();
  });

  it('drops a dependency uuid unknown everywhere and counts it', () => {
    const { b } = seedSource();
    const file = exported(fx.store, fx.src);
    file.tasks.find((t) => t.uuid === b.uuid)!.dependsOn = ['uuid-que-no-existe'];
    const board = fx.store.load(fx.dst);
    const { board: merged, summary } = mergeKanbanExport(board, file);
    expect(summary.droppedDependencies).toBe(1);
    expect(merged.tasks.find((t) => t.uuid === b.uuid)!.dependsOn).toEqual([]);
  });

  it('mergeKanbanExport does not mutate the board it receives', () => {
    seedSource();
    const board = fx.store.load(fx.dst);
    const before = JSON.stringify(board);
    mergeKanbanExport(board, exported(fx.store, fx.src));
    expect(JSON.stringify(board)).toBe(before);
  });

  it('an invalid file is rejected and nothing is saved', () => {
    const spy = vi.spyOn(fx.store, 'save');
    expect(fx.uc.importExport(fx.dst, { nope: true })).toEqual({ ok: false, error: 'not_an_export' });
    expect(fx.uc.importExport(fx.dst, { format: 'devia-kanban-export', version: 9 })).toEqual({
      ok: false,
      error: 'unsupported_version',
    });
    expect(spy).not.toHaveBeenCalled();
    expect(fx.onChange).not.toHaveBeenCalled();
  });

  it('frees an imported task whose only open block is a dependency that is already done here', () => {
    const s1 = fx.uc.createSpec(fx.src, 'uno', '');
    const s2 = fx.uc.createSpec(fx.src, 'dos', '');
    const b = fx.uc.createTask(fx.src, s1.id, 'B', '', [], { column: 'todo' });
    const c = fx.uc.createTask(fx.src, s2.id, 'C', '', [], { column: 'todo' });
    fx.uc.createTask(fx.src, s1.id, 'A', '', [b.id, c.id], { column: 'todo' });
    fx.uc.closeTask(fx.src, b.id);
    const file = exported(fx.store, fx.src, [s1.id]);
    fx.uc.importExport(fx.dst, file);
    const a = fx.store.load(fx.dst).tasks.find((t) => t.title === 'A')!;
    expect(a.blockReason).toBeUndefined();
    expect(a.column).toBe('todo');
  });

  it('re-targets a dependency block that pointed to a task done in the destination', () => {
    const s1 = fx.uc.createSpec(fx.src, 'uno', '');
    const b = fx.uc.createTask(fx.src, s1.id, 'B', '', [], { column: 'todo' });
    const a = fx.uc.createTask(fx.src, s1.id, 'A', '', [b.id], { column: 'todo' });
    fx.uc.importExport(fx.dst, exported(fx.store, fx.src));
    const dstB = fx.store.load(fx.dst).tasks.find((t) => t.uuid === b.uuid)!;
    fx.uc.closeTask(fx.dst, dstB.id);
    // A newer copy of A still says "blocked on B".
    const file = exported(fx.store, fx.src);
    const exp = file.tasks.find((t) => t.uuid === a.uuid)!;
    exp.updatedAt += 1000;
    fx.uc.importExport(fx.dst, file);
    const dstA = fx.store.load(fx.dst).tasks.find((t) => t.uuid === a.uuid)!;
    expect(dstA.blockReason).toBeUndefined();
  });

  it('copies only known fields from the file, never extra keys', () => {
    seedSource();
    const file = exported(fx.store, fx.src);
    (file.tasks[0] as unknown as Record<string, unknown>)['evil'] = 'x';
    (file.tasks[0]!.thread[0] as unknown as Record<string, unknown>)['evil'] = 'x';
    (file.specs[0] as unknown as Record<string, unknown>)['evil'] = 'x';
    fx.uc.importExport(fx.dst, file);
    const board = fx.store.load(fx.dst);
    expect(JSON.stringify(board)).not.toContain('evil');
  });

  it('does not import verification receipts that vouch for a commit of another repository', () => {
    const s1 = fx.uc.createSpec(fx.src, 'uno', '');
    const a = fx.uc.createTask(fx.src, s1.id, 'A', '', [], { column: 'todo' });
    fx.store.load(fx.src).tasks[0]!.verificationStatus = 'verified';
    const file = exported(fx.store, fx.src);
    fx.uc.importExport(fx.dst, file);
    const dstA = fx.store.load(fx.dst).tasks.find((t) => t.uuid === a.uuid)!;
    expect(dstA.verificationStatus).toBeUndefined();
    expect(dstA.verification).toBeUndefined();
  });

  it('ignores a task depending on itself', () => {
    seedSource();
    const file = exported(fx.store, fx.src);
    file.tasks[0]!.dependsOn = [file.tasks[0]!.uuid];
    fx.uc.importExport(fx.dst, file);
    expect(fx.store.load(fx.dst).tasks.find((t) => t.uuid === file.tasks[0]!.uuid)!.dependsOn).toEqual([]);
  });
});
