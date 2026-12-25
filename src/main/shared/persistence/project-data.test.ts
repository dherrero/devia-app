import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { projectDataDir, relocateProjectData } from './project-data';

describe('project data folders (S-108 Z3-1, Z3-5)', () => {
  let tmp: string;
  let deviaDir: string;
  let ws: string;

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devia-pdata-')));
    deviaDir = path.join(tmp, 'devia');
    ws = path.join(tmp, 'ws');
    fs.mkdirSync(ws, { recursive: true });
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const project = (rel: string): string => {
    const abs = path.join(ws, rel);
    fs.mkdirSync(abs, { recursive: true });
    return abs;
  };
  const key = (p: string): string => p.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const dirOf = (abs: string): string => projectDataDir(deviaDir, key(abs), abs);
  const put = (abs: string, file: string, text: string): void => fs.writeFileSync(path.join(dirOf(abs), file), text);
  const get = (abs: string, file: string): string | null => {
    try { return fs.readFileSync(path.join(dirOf(abs), file), 'utf8'); } catch { return null; }
  };

  it('keeps the folder a released version used', () => {
    const abs = project('app');
    const old = path.join(deviaDir, 'projects', key(abs));
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, 'kanban.json'), 'board');

    expect(dirOf(abs)).toBe(old);
    expect(get(abs, 'kanban.json')).toBe('board');
  });

  it('gives the second of two colliding projects its own copy', () => {
    const [first, second] = [project('my-app'), project('my_app')];
    put(first, 'kanban.json', 'shared');

    expect(dirOf(second)).not.toBe(dirOf(first));
    expect(get(second, 'kanban.json')).toBe('shared');
    put(second, 'kanban.json', 'mine');
    expect(get(first, 'kanban.json')).toBe('shared');
  });

  it('carries the data of a renamed folder and of the projects inside it', () => {
    const child = project('group/app');
    put(project('group'), 'memory.json', 'g');
    put(child, 'session-1.json', JSON.stringify({ id: '1', project: 'group/app' }));
    fs.renameSync(path.join(ws, 'group'), path.join(ws, 'renamed'));

    relocateProjectData(deviaDir, ws, 'group', 'renamed', [key]);

    const moved = path.join(ws, 'renamed', 'app');
    expect(get(path.join(ws, 'renamed'), 'memory.json')).toBe('g');
    expect(JSON.parse(get(moved, 'session-1.json')!)).toEqual({ id: '1', project: 'renamed/app' });
    fs.mkdirSync(child, { recursive: true });
    expect(get(child, 'session-1.json')).toBeNull();
  });

  it('merges into a folder left behind at the new path without overwriting', () => {
    const from = project('a');
    put(from, 'kanban.json', 'moved');
    const to = path.join(ws, 'b');
    const stale = path.join(deviaDir, 'projects', key(to));
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(path.join(stale, 'kanban.json'), 'stale');
    fs.renameSync(from, to);

    relocateProjectData(deviaDir, ws, 'a', 'b', [key]);

    expect(get(to, 'kanban.json')).toBe('moved');
    expect(fs.readdirSync(dirOf(to)).some((f) => f.startsWith('kanban.json.'))).toBe(true);
  });

  it('survives a rename that only changes the case', () => {
    const from = project('app');
    put(from, 'session-1.json', JSON.stringify({ id: '1', project: 'app' }));
    fs.renameSync(from, path.join(ws, 'App'));

    relocateProjectData(deviaDir, ws, 'app', 'App', [key]);

    const to = path.join(ws, 'App');
    expect(JSON.parse(get(to, 'session-1.json')!)).toEqual({ id: '1', project: 'App' });
    expect(fs.readdirSync(dirOf(to)).filter((f) => f.includes('.previous'))).toEqual([]);
  });
});
