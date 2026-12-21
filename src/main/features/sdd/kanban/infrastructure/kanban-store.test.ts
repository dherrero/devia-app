import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { KanbanStore } from './kanban-store';
import { KanbanUseCase } from '../application/kanban.use-case';

function setup() {
  const deviaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-kstore-'));
  const store = new KanbanStore(() => deviaDir);
  const uc = new KanbanUseCase(store);
  const project = '/proj';
  return { deviaDir, store, uc, project, cleanup: () => fs.rmSync(deviaDir, { recursive: true, force: true }) };
}

describe('KanbanStore — archived spec visibility (T-140)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  it('boardView hides archived specs + their tasks by default, shows with includeArchived', () => {
    const open = fx.uc.createSpec(fx.project, 'open', '');
    const gone = fx.uc.createSpec(fx.project, 'gone', '');
    fx.uc.createTask(fx.project, open.id, 'keep', '');
    fx.uc.createTask(fx.project, gone.id, 'hidden', '');
    fx.uc.archiveSpec(fx.project, gone.id, { force: true });

    const def = fx.store.boardView(fx.project);
    expect(def.specs.map((s) => s.id)).toEqual([open.id]);
    expect(def.tasks).toHaveLength(1);

    const all = fx.store.boardView(fx.project, { includeArchived: true });
    expect(all.specs).toHaveLength(2);
    expect(all.tasks).toHaveLength(2);
  });

  it('archivedAt survives a reload from disk', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    fx.uc.archiveSpec(fx.project, s.id, { force: true });
    const fresh = new KanbanStore(() => fx.deviaDir);
    expect(fresh.boardView(fx.project).specs).toHaveLength(0);
    expect(fresh.boardView(fx.project, { includeArchived: true }).specs).toHaveLength(1);
  });
});

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('KanbanStore — stable uuids (S-97)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  const boardFile = () =>
    path.join(fx.deviaDir, 'projects', KanbanStore.keyForPath(fx.project), 'kanban.json');

  it('createSpec and createTask mint distinct v4 uuids; spec starts with updatedAt = createdAt', () => {
    const a = fx.uc.createSpec(fx.project, 'a', '');
    const b = fx.uc.createSpec(fx.project, 'b', '');
    const t = fx.uc.createTask(fx.project, a.id, 't', '');
    expect(a.uuid).toMatch(UUID_V4);
    expect(b.uuid).toMatch(UUID_V4);
    expect(t.uuid).toMatch(UUID_V4);
    expect(new Set([a.uuid, b.uuid, t.uuid]).size).toBe(3);
    expect(a.updatedAt).toBe(a.createdAt);
  });

  it('thread messages and subagent logs carry a uuid', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    const t = fx.uc.createTask(fx.project, s.id, 't', '');
    fx.uc.comment(fx.project, t.id, 'user', 'hola');
    fx.uc.recordSubagentInvocation(fx.project, t.id, 'reviewer', 'sum');
    const view = fx.store.taskView(fx.project, t.id)!;
    expect(view.thread.length).toBeGreaterThan(1);
    for (const m of view.thread) expect(m.uuid).toMatch(UUID_V4);
    expect(view.subagentLog[0]!.uuid).toMatch(UUID_V4);
  });

  it('archive and reopen bump spec.updatedAt', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    fx.store.load(fx.project).specs[0]!.updatedAt = 1;
    fx.uc.archiveSpec(fx.project, s.id, { force: true });
    expect(fx.store.load(fx.project).specs[0]!.updatedAt).toBeGreaterThan(1);
    fx.store.load(fx.project).specs[0]!.updatedAt = 1;
    fx.uc.reopenSpec(fx.project, s.id);
    expect(fx.store.load(fx.project).specs[0]!.updatedAt).toBeGreaterThan(1);
  });

  it('a legacy board without uuids is migrated on load and the uuids are persisted', () => {
    fs.mkdirSync(path.dirname(boardFile()), { recursive: true });
    fs.writeFileSync(boardFile(), JSON.stringify({
      version: 1, projectPath: fx.project, nextSpecSeq: 2, nextTaskSeq: 2,
      specs: [{ id: 'S-1', title: 's', description: '', createdAt: 5 }],
      tasks: [{
        id: 'T-1', specId: 'S-1', title: 't', body: '', column: 'todo', dependsOn: [],
        sortIndex: 0, linkedCommits: [], createdAt: 5, updatedAt: 6,
        thread: [{ id: 'm1', author: 'user', body: 'x', createdAt: 5, read: true }],
        subagentLog: [{ id: 'a1', subagentName: 'n', summary: 's', invokedAt: 5 }],
      }],
    }));
    const first = new KanbanStore(() => fx.deviaDir).load(fx.project);
    expect(first.specs[0]!.uuid).toMatch(UUID_V4);
    expect(first.specs[0]!.updatedAt).toBe(5);
    expect(first.tasks[0]!.uuid).toMatch(UUID_V4);
    expect(first.tasks[0]!.thread[0]!.uuid).toMatch(UUID_V4);
    expect(first.tasks[0]!.subagentLog[0]!.uuid).toMatch(UUID_V4);

    const second = new KanbanStore(() => fx.deviaDir).load(fx.project);
    expect(second.specs[0]!.uuid).toBe(first.specs[0]!.uuid);
    expect(second.tasks[0]!.uuid).toBe(first.tasks[0]!.uuid);
    expect(second.tasks[0]!.thread[0]!.uuid).toBe(first.tasks[0]!.thread[0]!.uuid);
  });

  it('existing uuids are kept untouched by the migration', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    const fresh = new KanbanStore(() => fx.deviaDir).load(fx.project);
    expect(fresh.specs[0]!.uuid).toBe(s.uuid);
  });
});

describe('KanbanStore — specSummaries (T-141)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  it('counts tasks per column and excludes archived by default', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    fx.uc.createTask(fx.project, s.id, 'a', '', [], { column: 'todo' });
    const b = fx.uc.createTask(fx.project, s.id, 'b', '', [], { column: 'todo' });
    fx.uc.closeTask(fx.project, b.id);

    const [summary] = fx.store.specSummaries(fx.project);
    expect(summary?.totalTasks).toBe(2);
    expect(summary?.taskCounts.todo).toBe(1);
    expect(summary?.taskCounts.done).toBe(1);
    expect(summary?.archived).toBe(false);

    fx.uc.archiveSpec(fx.project, s.id, { force: true });
    expect(fx.store.specSummaries(fx.project)).toHaveLength(0);
    expect(fx.store.specSummaries(fx.project, { includeArchived: true })).toHaveLength(1);
  });
});

describe('KanbanStore — listBoard pagination + filters (T-141)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  it('paginates tasks and reports total/hasMore', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    for (let i = 0; i < 5; i++) fx.uc.createTask(fx.project, s.id, `t${i}`, 'body');

    const page1 = fx.store.listBoard(fx.project, { limit: 2, offset: 0 });
    expect(page1.total).toBe(5);
    expect(page1.tasks).toHaveLength(2);
    expect(page1.hasMore).toBe(true);

    const page3 = fx.store.listBoard(fx.project, { limit: 2, offset: 4 });
    expect(page3.tasks).toHaveLength(1);
    expect(page3.hasMore).toBe(false);
  });

  it('omits the body unless verbose', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    fx.uc.createTask(fx.project, s.id, 't', 'the body');
    expect(fx.store.listBoard(fx.project).tasks[0]).not.toHaveProperty('body');
    expect(fx.store.listBoard(fx.project, { verbose: true }).tasks[0]?.body).toBe('the body');
  });

  it('filters by specId and column', () => {
    const s1 = fx.uc.createSpec(fx.project, 's1', '');
    const s2 = fx.uc.createSpec(fx.project, 's2', '');
    fx.uc.createTask(fx.project, s1.id, 'a', '', [], { column: 'todo' });
    fx.uc.createTask(fx.project, s2.id, 'b', '', [], { column: 'todo' });
    const c = fx.uc.createTask(fx.project, s1.id, 'c', '', [], { column: 'todo' });
    fx.uc.moveTask(fx.project, c.id, 'in_progress');

    expect(fx.store.listBoard(fx.project, { specId: s1.id }).total).toBe(2);
    expect(fx.store.listBoard(fx.project, { column: 'in_progress' }).total).toBe(1);
    expect(fx.store.listBoard(fx.project, { specId: s1.id, column: 'todo' }).total).toBe(1);
  });
});

describe('KanbanStore — verification fields (S-68)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  it('loads a board written before the fields existed, and drops malformed ones', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    const t = fx.uc.createTask(fx.project, s.id, 'x', '');
    const file = path.join(fx.deviaDir, 'projects', KanbanStore.keyForPath(fx.project), 'kanban.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.tasks[0].verification = { commit: 5, passed: 'yes' };
    raw.tasks[0].verificationStatus = 'bogus';
    fs.writeFileSync(file, JSON.stringify(raw));
    const reloaded = new KanbanStore(() => fx.deviaDir).taskView(fx.project, t.id);
    expect(reloaded?.verification).toBeUndefined();
    expect(reloaded?.verificationStatus).toBeUndefined();
    expect(reloaded?.title).toBe('x');
  });

  it('keeps a well-formed receipt across a reload', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    const t = fx.uc.createTask(fx.project, s.id, 'x', '');
    const r = { taskId: t.id, commit: 'abc', checkedAt: 'now', passed: true, results: [] };
    fx.uc.recordVerification(fx.project, t.id, r);
    const reloaded = new KanbanStore(() => fx.deviaDir).taskView(fx.project, t.id);
    expect(reloaded?.verification).toEqual(r);
  });
});

describe('KanbanStore — review receipt (S-69)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  const good = {
    taskId: 'T-1', commit: 'abc', base: 'def', commitCount: 1, checkedAt: 'now', verdict: 'approved',
    reviewers: [{ agentId: 'a', status: 'DONE', summary: 's', trusted: true }, { agentId: 'b', status: 'DONE', summary: 's', trusted: true }],
  };

  it('keeps a well-formed receipt across a reload', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    const t = fx.uc.createTask(fx.project, s.id, 'x', '');
    fx.uc.recordDualReview(fx.project, t.id, good as never);
    expect(new KanbanStore(() => fx.deviaDir).taskView(fx.project, t.id)?.reviewReceipt).toEqual(good);
  });

  it('drops a receipt that has no recorded range', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    const t = fx.uc.createTask(fx.project, s.id, 'x', '');
    const file = path.join(fx.deviaDir, 'projects', KanbanStore.keyForPath(fx.project), 'kanban.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { base: _b, commitCount: _c, ...noRange } = good;
    raw.tasks[0].reviewReceipt = noRange;
    fs.writeFileSync(file, JSON.stringify(raw));
    expect(new KanbanStore(() => fx.deviaDir).taskView(fx.project, t.id)?.reviewReceipt).toBeUndefined();
  });

  it('drops a malformed receipt on load', () => {
    const s = fx.uc.createSpec(fx.project, 's', '');
    const t = fx.uc.createTask(fx.project, s.id, 'x', '');
    const file = path.join(fx.deviaDir, 'projects', KanbanStore.keyForPath(fx.project), 'kanban.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    raw.tasks[0].reviewReceipt = { ...good, verdict: 'great', reviewers: 'x' };
    fs.writeFileSync(file, JSON.stringify(raw));
    expect(new KanbanStore(() => fx.deviaDir).taskView(fx.project, t.id)?.reviewReceipt).toBeUndefined();
  });
});
