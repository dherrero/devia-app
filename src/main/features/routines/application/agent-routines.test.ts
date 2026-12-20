import { describe, expect, it, vi } from 'vitest';
import type { Routine, RoutineRun } from '../../../../shared/domain/routine';
import type { RoutineStore } from '../domain/ports';
import { createRoutinesHandlers } from '../ipc/routines.ipc';
import { createAgentRoutines } from './agent-routines';

const NOW = new Date(2026, 11, 20, 10, 0).getTime();

class MemStore implements RoutineStore {
  routines: Routine[] = [];
  runs: RoutineRun[] = [];
  renameProject(): number { return 0; }
  deleteProject(): number { return 0; }
  listRoutines() { return this.routines.map((r) => ({ ...r })); }
  saveRoutine(r: Routine) {
    const i = this.routines.findIndex((x) => x.id === r.id);
    if (i >= 0) this.routines[i] = { ...r }; else this.routines.push({ ...r });
  }
  deleteRoutine(id: string) { this.routines = this.routines.filter((r) => r.id !== id); }
  listRuns(id: string) { return this.runs.filter((r) => r.routineId === id); }
  saveRun(run: RoutineRun) { this.runs.push(run); }
}

function setup() {
  const store = new MemStore();
  let n = 0;
  const handlers = createRoutinesHandlers({
    store,
    scheduler: { runNow: vi.fn(async () => ({ ok: true })) },
    validateProject: (p) => p === 'proj' || p === 'other',
    specExists: () => true,
    now: () => NOW,
    newId: () => `id-${++n}`,
  });
  const agent = createAgentRoutines({ handlers, store, now: () => NOW });
  return { store, handlers, agent };
}

const ctx = { project: 'proj' };
const create = { op: 'create' as const, name: 'Weekly', schedule: { kind: 'daily' as const, time: '09:00' }, action: { kind: 'prompt' as const, text: 'go' } };
const userRoutine = (over: Partial<Routine> = {}): Routine => ({
  id: 'u1', name: 'mine', project: 'proj', schedule: { kind: 'daily', time: '08:00' },
  action: { kind: 'prompt', text: 'x' }, enabled: true, createdAt: 0, nextRunAt: null, ...over,
});

describe('agent routines service (S-96)', () => {
  it('list shows user and agent routines of the session project only', () => {
    const { store, agent } = setup();
    store.saveRoutine(userRoutine());
    store.saveRoutine(userRoutine({ id: 'o1', project: 'other' }));
    const res = agent.call({ op: 'list' }, ctx);
    const list = JSON.parse(res.text) as Array<{ id: string; editable: boolean }>;
    expect(list.map((r) => r.id)).toEqual(['u1']);
    expect(list[0]?.editable).toBe(false);
  });

  it('create ignores a project passed in args and uses ctx.project', () => {
    const { store, agent } = setup();
    const res = agent.call({ ...create, project: 'other' } as never, ctx);
    expect(res.isError).toBeUndefined();
    expect(store.routines[0]?.project).toBe('proj');
  });

  it('create stamps createdBy agent, enabled by default', () => {
    const { store, agent } = setup();
    agent.call(create, ctx);
    expect(store.routines[0]).toMatchObject({ createdBy: 'agent', enabled: true });
  });

  it('create rejects openPr true even with isolate', () => {
    const { store, agent } = setup();
    const res = agent.call({ ...create, openPr: true, isolate: true }, ctx);
    expect(res.isError).toBe(true);
    expect(store.routines).toHaveLength(0);
  });

  it('create rejects cron every minute', () => {
    const { store, agent } = setup();
    const res = agent.call({ ...create, schedule: { kind: 'cron', expr: '* * * * *' } }, ctx);
    expect(res.isError).toBe(true);
    expect(store.routines).toHaveLength(0);
  });

  it('create rejects an invalid schedule and an empty prompt with a readable error', () => {
    const { agent } = setup();
    expect(agent.call({ ...create, schedule: { kind: 'daily', time: '9am' } }, ctx).isError).toBe(true);
    expect(agent.call({ ...create, action: { kind: 'prompt', text: '  ' } }, ctx).isError).toBe(true);
  });

  it('create rejects the 11th agent routine and delete frees a slot', () => {
    const { agent } = setup();
    for (let i = 0; i < 10; i++) expect(agent.call({ ...create, name: `r${i}` }, ctx).isError).toBeUndefined();
    expect(agent.call(create, ctx).isError).toBe(true);
    expect(agent.call({ op: 'delete', id: 'id-1' }, ctx).isError).toBeUndefined();
    expect(agent.call(create, ctx).isError).toBeUndefined();
  });

  it('routine run session cannot create update set_enabled or delete but can list and runs', () => {
    const { store, agent } = setup();
    agent.call(create, ctx);
    const inRun = { project: 'proj', runKey: 'routine:id-1:run-1' };
    expect(agent.call(create, inRun).isError).toBe(true);
    expect(agent.call({ op: 'update', id: 'id-1', name: 'x' }, inRun).isError).toBe(true);
    expect(agent.call({ op: 'set_enabled', id: 'id-1', enabled: false }, inRun).isError).toBe(true);
    expect(agent.call({ op: 'delete', id: 'id-1' }, inRun).isError).toBe(true);
    expect(store.routines).toHaveLength(1);
    expect(agent.call({ op: 'list' }, inRun).isError).toBeUndefined();
    expect(agent.call({ op: 'runs', id: 'id-1' }, inRun).isError).toBeUndefined();
  });

  it('update, set_enabled and delete refuse a user routine', () => {
    const { store, agent } = setup();
    store.saveRoutine(userRoutine());
    expect(agent.call({ op: 'update', id: 'u1', name: 'x' }, ctx).isError).toBe(true);
    expect(agent.call({ op: 'set_enabled', id: 'u1', enabled: false }, ctx).isError).toBe(true);
    expect(agent.call({ op: 'delete', id: 'u1' }, ctx).isError).toBe(true);
    expect(store.routines[0]).toMatchObject({ name: 'mine', enabled: true });
  });

  it('refuses routines of another project', () => {
    const { store, agent } = setup();
    store.saveRoutine(userRoutine({ id: 'a9', project: 'other', createdBy: 'agent' }));
    expect(agent.call({ op: 'delete', id: 'a9' }, ctx).isError).toBe(true);
    expect(agent.call({ op: 'runs', id: 'a9' }, ctx).isError).toBe(true);
  });

  it('update keeps createdBy and the project, and applies the new fields', () => {
    const { store, agent } = setup();
    agent.call(create, ctx);
    const res = agent.call({ op: 'update', id: 'id-1', name: 'Renamed', schedule: { kind: 'daily', time: '11:00' } }, ctx);
    expect(res.isError).toBeUndefined();
    expect(store.routines[0]).toMatchObject({ name: 'Renamed', createdBy: 'agent', project: 'proj', schedule: { kind: 'daily', time: '11:00' } });
  });

  it('update rejects a too-frequent schedule and openPr', () => {
    const { agent } = setup();
    agent.call(create, ctx);
    expect(agent.call({ op: 'update', id: 'id-1', schedule: { kind: 'cron', expr: '*/5 * * * *' } }, ctx).isError).toBe(true);
    expect(agent.call({ op: 'update', id: 'id-1', openPr: true }, ctx).isError).toBe(true);
  });

  it('set_enabled turns an agent routine off and on', () => {
    const { store, agent } = setup();
    agent.call(create, ctx);
    agent.call({ op: 'set_enabled', id: 'id-1', enabled: false }, ctx);
    expect(store.routines[0]).toMatchObject({ enabled: false, nextRunAt: null });
    agent.call({ op: 'set_enabled', id: 'id-1', enabled: true }, ctx);
    expect(store.routines[0]?.enabled).toBe(true);
  });

  it('the renderer save path never stamps createdBy', () => {
    const { store, handlers } = setup();
    handlers.save({ name: 'U', project: 'proj', schedule: { kind: 'daily', time: '09:00' }, action: { kind: 'prompt', text: 'x' }, enabled: true });
    expect(store.routines[0]?.createdBy).toBeUndefined();
  });
});
