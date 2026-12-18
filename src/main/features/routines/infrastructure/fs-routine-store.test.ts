import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Routine, RoutineRun } from '../../../../shared/domain/routine';
import { FsRoutineStore } from './fs-routine-store';

let dir: string;
let file: string;

const routine = (id: string): Routine => ({
  id,
  name: `r-${id}`,
  project: '/p',
  schedule: { kind: 'daily', time: '08:00' },
  action: { kind: 'prompt', text: 'hi' },
  enabled: true,
  createdAt: 1,
  nextRunAt: 2,
});

const run = (id: string, routineId: string, startedAt: number): RoutineRun => ({
  id,
  routineId,
  trigger: 'schedule',
  startedAt,
  status: 'completed',
  turns: 1,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'routines-'));
  file = path.join(dir, 'routines.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('FsRoutineStore', () => {
  it('persists routines across instances', () => {
    new FsRoutineStore(file).saveRoutine(routine('a'));
    expect(new FsRoutineStore(file).listRoutines()).toEqual([routine('a')]);
  });

  it('saveRoutine replaces by id', () => {
    const s = new FsRoutineStore(file);
    s.saveRoutine(routine('a'));
    s.saveRoutine({ ...routine('a'), name: 'renamed' });
    expect(s.listRoutines()).toHaveLength(1);
    expect(s.listRoutines()[0]?.name).toBe('renamed');
  });

  it('keeps the 50 newest runs, newest first', () => {
    const s = new FsRoutineStore(file);
    for (let i = 0; i < 55; i++) s.saveRun(run(`run-${i}`, 'a', i));
    const runs = s.listRuns('a');
    expect(runs).toHaveLength(50);
    expect(runs[0]?.id).toBe('run-54');
    expect(runs[49]?.id).toBe('run-5');
  });

  it('saveRun replaces by id', () => {
    const s = new FsRoutineStore(file);
    s.saveRun(run('x', 'a', 1));
    s.saveRun({ ...run('x', 'a', 1), status: 'failed' });
    expect(s.listRuns('a')).toHaveLength(1);
    expect(s.listRuns('a')[0]?.status).toBe('failed');
  });

  it('deleteRoutine removes its runs', () => {
    const s = new FsRoutineStore(file);
    s.saveRoutine(routine('a'));
    s.saveRun(run('x', 'a', 1));
    s.deleteRoutine('a');
    expect(s.listRoutines()).toEqual([]);
    expect(s.listRuns('a')).toEqual([]);
  });

  it('a corrupt file yields empty lists and keeps a .corrupt copy', () => {
    fs.writeFileSync(file, '{not json');
    const s = new FsRoutineStore(file);
    expect(s.listRoutines()).toEqual([]);
    expect(fs.readdirSync(dir).some((f) => f.startsWith('routines.json.corrupt-'))).toBe(true);
  });

  it('writes atomically: no temp file is left behind', () => {
    new FsRoutineStore(file).saveRoutine(routine('a'));
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('renameProject rewrites a project and its descendants, not look-alikes', () => {
    const s = new FsRoutineStore(file);
    s.saveRoutine({ ...routine('a'), project: 'work/app' });
    s.saveRoutine({ ...routine('b'), project: 'work/app/sub' });
    s.saveRoutine({ ...routine('c'), project: 'work/app2' });
    expect(s.renameProject('work/app', 'moved/app')).toBe(2);
    const by = Object.fromEntries(new FsRoutineStore(file).listRoutines().map((r) => [r.id, r.project]));
    expect(by).toEqual({ a: 'moved/app', b: 'moved/app/sub', c: 'work/app2' });
  });

  it('deleteProject removes the routines and runs of a project and descendants only', () => {
    const s = new FsRoutineStore(file);
    s.saveRoutine({ ...routine('a'), project: 'work/app' });
    s.saveRoutine({ ...routine('b'), project: 'work/app/sub' });
    s.saveRoutine({ ...routine('c'), project: 'work/app2' });
    s.saveRun(run('r1', 'a', 1));
    s.saveRun(run('r2', 'c', 2));
    expect(s.deleteProject('work/app')).toBe(2);
    expect(s.listRoutines().map((r) => r.id)).toEqual(['c']);
    expect(s.listRuns('a')).toEqual([]);
    expect(s.listRuns('c')).toHaveLength(1);
    expect(s.deleteProject('nothing')).toBe(0);
  });
});
