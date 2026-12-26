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

  /** A folder as a released version left it: data, no owner. */
  const released = (abs: string, files: Record<string, string>): string => {
    const dir = path.join(deviaDir, 'projects', key(abs));
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return dir;
  };
  const session = (rel: string): string => JSON.stringify({ project: rel });

  it('gives the second of two colliding projects its own sessions and a copy of the board', () => {
    const [first, second] = [project('my-app'), project('my_app')];
    released(first, { 'kanban.json': 'shared', 'session-1.json': session('my-app'), 'session-2.json': session('my_app') });
    dirOf(first);

    expect(dirOf(second)).not.toBe(dirOf(first));
    expect(get(second, 'kanban.json')).toBe('shared');
    put(second, 'kanban.json', 'mine');
    expect(get(first, 'kanban.json')).toBe('shared');
    expect(get(second, 'session-2.json')).not.toBeNull();
    expect(get(second, 'session-1.json')).toBeNull();
    expect(get(first, 'session-2.json')).toBeNull();
  });

  it('gives a project created later under a colliding name nothing of the other', () => {
    const first = project('my-app');
    put(first, 'kanban.json', 'first');

    expect(get(project('my_app'), 'kanban.json')).toBeNull();
  });

  it('still finds the data of the second once the first is gone', () => {
    const [first, second] = [project('my-app'), project('my_app')];
    put(first, 'kanban.json', 'first');
    put(second, 'kanban.json', 'second');
    fs.rmSync(first, { recursive: true });

    expect(get(second, 'kanban.json')).toBe('second');
  });

  it('takes only its own when renaming out of a folder two projects still share', () => {
    const from = project('my-app');
    const other = project('my_app');
    released(from, { 'kanban.json': 'shared', 'session-1.json': session('my-app'), 'session-2.json': session('my_app') });
    fs.renameSync(from, path.join(ws, 'b'));

    relocateProjectData(deviaDir, ws, 'my-app', 'b', [key]);

    expect(get(path.join(ws, 'b'), 'kanban.json')).toBe('shared');
    expect(get(path.join(ws, 'b'), 'session-2.json')).toBeNull();
    expect(get(other, 'kanban.json')).toBe('shared');
    expect(get(other, 'session-2.json')).not.toBeNull();
  });

  /** Sessions are named with one folding of the path, the board with another. */
  describe('two naming schemes', () => {
    const sessionKey = (p: string): string => p.replace(/[/\\:]/g, '-').replace(/^-/, '');
    const dirs = (abs: string): [string, string] =>
      [projectDataDir(deviaDir, sessionKey(abs), abs), projectDataDir(deviaDir, key(abs), abs)];

    it.each([['myapp', 'my_app'], ['my_app', 'my-app'], ['my-app', 'my_app']])('renames %s to %s keeping both', (fromRel, toRel) => {
      const from = project(fromRel);
      const [sessions, board] = dirs(from);
      fs.writeFileSync(path.join(sessions, 'session-1.json'), session(fromRel));
      fs.writeFileSync(path.join(board, 'kanban.json'), 'board');
      fs.renameSync(from, path.join(ws, toRel));

      relocateProjectData(deviaDir, ws, fromRel, toRel, [sessionKey, key]);

      const [newSessions, newBoard] = dirs(path.join(ws, toRel));
      expect(JSON.parse(fs.readFileSync(path.join(newSessions, 'session-1.json'), 'utf8'))).toEqual({ project: toRel });
      expect(fs.readFileSync(path.join(newBoard, 'kanban.json'), 'utf8')).toBe('board');
    });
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
