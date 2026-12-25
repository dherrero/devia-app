import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryProjectRegistry } from '../../features/claude-runner/infrastructure/in-memory-project-registry';
import { migrateWorktreeMemoryStores } from '../../features/memory/infrastructure/worktree-memory-migration';
import { MemoryStore } from '../../features/memory/infrastructure/memory-store';
import { FsRoutineStore } from '../../features/routines/infrastructure/fs-routine-store';
import { KanbanStore } from '../../features/sdd/kanban/infrastructure/kanban-store';
import { FsSessionStore } from '../../features/sessions/infrastructure/fs-session-store';
import { FsConfigRepository } from '../../features/workspace/infrastructure/fs-config-repository';
import { FsStateStore } from './fs-state-store';

let dir: string;
let workspace: string;
const posix = process.platform !== 'win32' && process.getuid?.() !== 0;
const SID = 'a1b2c3d4-e5f6-7890-abcd-ef0123456789';
const read = (file: string): string => fs.readFileSync(file, 'utf8');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stores-'));
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'stores-ws-'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of [dir, workspace]) fs.rmSync(d, { recursive: true, force: true });
});

function stateStore(root: string, pins: string[] = []) {
  const registry = new InMemoryProjectRegistry();
  let pinned = pins;
  const store = new FsStateStore({
    config: { deviaDir: () => dir, get: () => ({ workspaceRoot: root }) } as never,
    registry,
    pinned: { list: () => pinned, set: (v: string[]) => { pinned = v; } } as never,
    sessions: { isValidSessionId: () => false } as never,
  });
  return { store, registry, pinned: () => pinned };
}

describe('state.json', () => {
  const file = () => path.join(dir, 'state.json');

  it('keeps pins and projects while the workspace folder is missing', () => {
    fs.writeFileSync(file(), JSON.stringify({ pinnedProjects: ['a'], projects: { a: { preferredAgentId: 'codex' } } }));
    const { store } = stateStore(path.join(workspace, 'unmounted'));
    store.load();
    store.save();
    const saved = JSON.parse(read(file()));
    expect(saved.pinnedProjects).toEqual(['a']);
    expect(saved.projects.a.preferredAgentId).toBe('codex');
  });

  it('sets a corrupt file aside instead of overwriting it', () => {
    fs.writeFileSync(file(), '{ "pinnedProjects": [');
    const { store } = stateStore(workspace);
    store.load();
    store.save();
    expect(read(`${file()}.corrupt`)).toBe('{ "pinnedProjects": [');
  });

  it.runIf(posix)('never overwrites a file it could not read', () => {
    fs.writeFileSync(file(), '{"pinnedProjects":["a"],"projects":{}}');
    fs.chmodSync(file(), 0o000);
    const { store } = stateStore(workspace);
    store.load();
    store.save();
    fs.chmodSync(file(), 0o600);
    expect(read(file())).toContain('"a"');
  });
});

describe('session files', () => {
  const session = { id: SID, project: 'p', createdAt: 1, updatedAt: 2, messages: [] };
  const build = () => {
    fs.mkdirSync(path.join(workspace, 'p'), { recursive: true });
    return new FsSessionStore({ deviaDir: () => dir, get: () => ({ workspaceRoot: workspace }) } as never);
  };
  const fileIn = (): string => {
    const projects = path.join(dir, 'projects');
    return path.join(projects, fs.readdirSync(projects)[0]!, `session-${SID}.json`);
  };

  it('a truncated session is set aside before the next save writes over it', () => {
    const store = build();
    store.save('p', session);
    fs.writeFileSync(fileIn(), '{"id":');
    expect(store.load('p', SID)).toBeNull();
    store.save('p', session);
    expect(read(`${fileIn()}.corrupt`)).toBe('{"id":');
  });

  it.runIf(posix)('a session that could not be read is kept, not overwritten', () => {
    const store = build();
    store.save('p', { ...session, messages: ['history'] });
    fs.chmodSync(fileIn(), 0o000);
    expect(store.load('p', SID)).toBeNull();
    fs.chmodSync(fileIn(), 0o600);
    store.save('p', session);
    expect(read(`${fileIn()}.corrupt`)).toContain('history');
  });

  it.runIf(posix)('a failed save is reported to the caller', () => {
    const store = build();
    store.save('p', session);
    const folder = path.dirname(fileIn());
    fs.chmodSync(folder, 0o500);
    try {
      expect(() => store.save('p', session)).toThrow();
    } finally {
      fs.chmodSync(folder, 0o700);
    }
  });
});

describe('devia-app.config.json', () => {
  // os.homedir() reads $HOME on posix: the repository lands inside the temporary folder.
  let previousHome: string | undefined;
  beforeEach(() => { previousHome = process.env['HOME']; process.env['HOME'] = dir; });
  afterEach(() => { process.env['HOME'] = previousHome; });
  const prepare = (body: string): string => {
    const file = new FsConfigRepository().configPath();
    expect(file.startsWith(dir)).toBe(true);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return file;
  };

  it.runIf(posix)('keeps a copy of an invalid config before the first write', () => {
    const file = prepare('{ "workspaceRoot": "/x", }');
    new FsConfigRepository().set({ lastProjectPath: 'p' } as never);
    expect(read(`${file}.corrupt`)).toBe('{ "workspaceRoot": "/x", }');
  });

  it.runIf(posix)('refuses to write over a config it cannot read', () => {
    const file = prepare('{"workspaceRoot":"/x"}');
    fs.chmodSync(file, 0o000);
    expect(() => new FsConfigRepository().set({ lastProjectPath: 'p' } as never)).toThrow();
    fs.chmodSync(file, 0o600);
    expect(read(file)).toBe('{"workspaceRoot":"/x"}');
  });
});

describe('other Devia stores', () => {
  it('kanban and memory set a corrupt file aside', () => {
    const kanban = new KanbanStore(() => dir);
    const memory = new MemoryStore(() => dir);
    const folder = path.join(dir, 'projects', KanbanStore.keyForPath('/ws/p'));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'kanban.json'), '{bad');
    fs.writeFileSync(path.join(folder, 'memory.json'), '{bad');
    kanban.load('/ws/p');
    memory.load('project', '/ws/p');
    expect(read(path.join(folder, 'kanban.json.corrupt'))).toBe('{bad');
    expect(read(path.join(folder, 'memory.json.corrupt'))).toBe('{bad');
  });

  it.runIf(posix)('routines that could not be read are never written over', () => {
    const file = path.join(dir, 'routines.json');
    fs.writeFileSync(file, '{"version":1,"routines":[{"id":"kept"}],"runs":[]}', { mode: 0o000 });
    const store = new FsRoutineStore(file);
    expect(() => store.saveRoutine({ id: 'new' } as never)).toThrow();
    fs.chmodSync(file, 0o600);
    expect(read(file)).toContain('kept');
  });

  it('a kanban file of an unknown version is preserved', () => {
    const folder = path.join(dir, 'projects', KanbanStore.keyForPath('/ws/q'));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'kanban.json'), '{"version":9}');
    new KanbanStore(() => dir).load('/ws/q');
    expect(read(path.join(folder, 'kanban.json.corrupt'))).toBe('{"version":9}');
  });
});

describe('review follow-ups', () => {
  it.runIf(posix)('a session read again later is still moved aside before it is overwritten', () => {
    fs.mkdirSync(path.join(workspace, 'p'), { recursive: true });
    const store = new FsSessionStore({ deviaDir: () => dir, get: () => ({ workspaceRoot: workspace }) } as never);
    const session = { id: SID, project: 'p', createdAt: 1, updatedAt: 2, messages: ['history'] };
    store.save('p', session);
    const projects = path.join(dir, 'projects');
    const file = path.join(projects, fs.readdirSync(projects)[0]!, `session-${SID}.json`);
    fs.chmodSync(file, 0o000);
    store.load('p', SID); // the thread shows empty
    fs.chmodSync(file, 0o600);
    store.load('p', SID); // the save use case reads it again
    store.save('p', { ...session, messages: ['new only'] });
    expect(read(`${file}.corrupt`)).toContain('history');
  });

  it('the worktree memory migration does not replace a corrupt base store', () => {
    const projects = path.join(dir, 'projects');
    const marker = MemoryStore.keyForPath(path.join(dir, 'worktrees'));
    const orphan = path.join(projects, `${marker}-ws-p-${SID}`);
    fs.mkdirSync(path.join(projects, 'ws-p'), { recursive: true });
    fs.mkdirSync(orphan, { recursive: true });
    fs.writeFileSync(path.join(projects, 'ws-p', 'memory.json'), '{bad');
    fs.writeFileSync(path.join(orphan, 'memory.json'), JSON.stringify({
      version: 1, scope: 'project', observations: [{ id: 'obs-1', title: 't', content: 'c', type: 'manual', createdAt: 1 }],
      sessions: [], prompts: [], nextObsSeq: 2, nextSessionSeq: 1, nextPromptSeq: 1,
    }));
    migrateWorktreeMemoryStores(dir);
    expect(read(path.join(projects, 'ws-p', 'memory.json.corrupt'))).toBe('{bad');
  });
});
