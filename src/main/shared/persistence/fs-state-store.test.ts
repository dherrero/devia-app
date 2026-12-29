import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FsStateStore } from './fs-state-store';
import { InMemoryProjectRegistry } from '../../features/claude-runner/infrastructure/in-memory-project-registry';

describe('FsStateStore — preferredAgentId (S-53)', () => {
  let dir: string;
  let workspace: string;

  const build = (registry: InMemoryProjectRegistry) =>
    new FsStateStore({
      config: {
        deviaDir: () => dir,
        get: () => ({ workspaceRoot: workspace }),
      } as never,
      registry,
      pinned: { list: () => [], set: () => undefined } as never,
      sessions: { isValidSessionId: () => false } as never,
    });

  const stateFile = () => path.join(dir, 'state.json');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-state-'));
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-ws-'));
    fs.mkdirSync(path.join(workspace, 'proj-a'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('writes the project agent when set and survives a reload', () => {
    const first = new InMemoryProjectRegistry();
    first.getOrCreate('proj-a').preferredAgentId = 'codex';
    build(first).save();
    expect(JSON.parse(fs.readFileSync(stateFile(), 'utf8')).projects['proj-a'].preferredAgentId).toBe('codex');

    const second = new InMemoryProjectRegistry();
    build(second).load();
    expect(second.getOrCreate('proj-a').preferredAgentId).toBe('codex');
  });

  it('omits the key from state.json when the project has no agent', () => {
    const registry = new InMemoryProjectRegistry();
    registry.getOrCreate('proj-a');
    build(registry).save();
    expect('preferredAgentId' in JSON.parse(fs.readFileSync(stateFile(), 'utf8')).projects['proj-a']).toBe(false);
  });

  it('loads a legacy state.json without the field as null', () => {
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({ pinnedProjects: [], projects: { 'proj-a': { newSession: false, activeSessionId: null } } }),
    );
    const registry = new InMemoryProjectRegistry();
    build(registry).load();
    expect(registry.getOrCreate('proj-a').preferredAgentId).toBeNull();
  });

  it.each([[42], [{ id: 'codex' }], ['']])('loads a non-string or empty value (%j) as null', (bad) => {
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({
        pinnedProjects: [],
        projects: { 'proj-a': { newSession: false, activeSessionId: null, preferredAgentId: bad } },
      }),
    );
    const registry = new InMemoryProjectRegistry();
    build(registry).load();
    expect(registry.getOrCreate('proj-a').preferredAgentId).toBeNull();
  });
});

describe('FsStateStore — roleAgents (S-56)', () => {
  let dir: string;
  let workspace: string;

  const build = (registry: InMemoryProjectRegistry) =>
    new FsStateStore({
      config: { deviaDir: () => dir, get: () => ({ workspaceRoot: workspace }) } as never,
      registry,
      pinned: { list: () => [], set: () => undefined } as never,
      sessions: { isValidSessionId: () => false } as never,
    });
  const stateFile = () => path.join(dir, 'state.json');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-state-'));
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-ws-'));
    fs.mkdirSync(path.join(workspace, 'proj-a'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('writes the role map and restores it after a reload', () => {
    const first = new InMemoryProjectRegistry();
    first.getOrCreate('proj-a').roleAgents = { implementer: 'pi', reviewer: 'opencode' };
    build(first).save();
    expect(JSON.parse(fs.readFileSync(stateFile(), 'utf8')).projects['proj-a'].roleAgents).toEqual({
      implementer: 'pi',
      reviewer: 'opencode',
    });

    const second = new InMemoryProjectRegistry();
    build(second).load();
    expect(second.getOrCreate('proj-a').roleAgents).toEqual({ implementer: 'pi', reviewer: 'opencode' });
  });

  it('omits the key when the project has no role map', () => {
    const registry = new InMemoryProjectRegistry();
    registry.getOrCreate('proj-a');
    build(registry).save();
    expect('roleAgents' in JSON.parse(fs.readFileSync(stateFile(), 'utf8')).projects['proj-a']).toBe(false);
  });

  it('drops unknown roles and non-string agents from a hand-edited state.json', () => {
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({
        pinnedProjects: [],
        projects: {
          'proj-a': { newSession: false, activeSessionId: null, roleAgents: { implementer: 'pi', architect: 'x', reviewer: 7 } },
        },
      }),
    );
    const registry = new InMemoryProjectRegistry();
    build(registry).load();
    expect(registry.getOrCreate('proj-a').roleAgents).toEqual({ implementer: 'pi' });
  });
});

describe('FsStateStore — dualReview (S-69)', () => {
  let dir: string;

  const build = (registry: InMemoryProjectRegistry) =>
    new FsStateStore({
      config: { deviaDir: () => dir, get: () => ({ workspaceRoot: dir }) } as never,
      registry,
      pinned: { list: () => [], set: () => undefined } as never,
      sessions: { isValidSessionId: () => false } as never,
    });
  const stateFile = () => path.join(dir, 'state.json');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-state-dr-'));
    fs.mkdirSync(path.join(dir, 'proj-a'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes the setting and restores it after a reload', () => {
    const first = new InMemoryProjectRegistry();
    first.getOrCreate('proj-a').dualReview = { mode: 'always', reviewers: ['codex', 'gemini'] };
    build(first).save();
    expect(JSON.parse(fs.readFileSync(stateFile(), 'utf8')).projects['proj-a'].dualReview).toEqual({
      mode: 'always',
      reviewers: ['codex', 'gemini'],
    });
    const second = new InMemoryProjectRegistry();
    build(second).load();
    expect(second.getOrCreate('proj-a').dualReview).toEqual({ mode: 'always', reviewers: ['codex', 'gemini'] });
  });

  it('omits the key when the project is on the default', () => {
    const registry = new InMemoryProjectRegistry();
    registry.getOrCreate('proj-a').dualReview = { mode: 'sensitive' };
    registry.getOrCreate('proj-b');
    build(registry).save();
    const projects = JSON.parse(fs.readFileSync(stateFile(), 'utf8')).projects;
    expect('dualReview' in projects['proj-a']).toBe(false);
    expect('dualReview' in projects['proj-b']).toBe(false);
  });

  it('falls back to the default for a hand-edited garbage value', () => {
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({ pinnedProjects: [], projects: { 'proj-a': { newSession: false, activeSessionId: null, dualReview: { mode: 'sometimes' } } } }),
    );
    const registry = new InMemoryProjectRegistry();
    build(registry).load();
    expect(registry.getOrCreate('proj-a').dualReview).toEqual({ mode: 'sensitive' });
  });
});

describe('FsStateStore — workerContext', () => {
  let dir: string;

  const build = (registry: InMemoryProjectRegistry) =>
    new FsStateStore({
      config: { deviaDir: () => dir, get: () => ({ workspaceRoot: dir }) } as never,
      registry,
      pinned: { list: () => [], set: () => undefined } as never,
      sessions: { isValidSessionId: () => false } as never,
    });
  const stateFile = () => path.join(dir, 'state.json');
  const persisted = () => JSON.parse(fs.readFileSync(stateFile(), 'utf8')).projects;
  const seed = (extra: Record<string, unknown>) =>
    fs.writeFileSync(
      stateFile(),
      JSON.stringify({ pinnedProjects: [], projects: { 'proj-a': { newSession: false, activeSessionId: null, ...extra } } }),
    );

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-state-wc-'));
    fs.mkdirSync(path.join(dir, 'proj-a'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('writes the setting and restores it after a reload', () => {
    const context = { reviewer: { level: 'minimal' as const } };
    const first = new InMemoryProjectRegistry();
    first.getOrCreate('proj-a').workerContext = context;
    build(first).save();
    expect(persisted()['proj-a'].workerContext).toEqual(context);
    const second = new InMemoryProjectRegistry();
    build(second).load();
    expect(second.getOrCreate('proj-a').workerContext).toEqual(context);
  });

  it('keeps an absent key absent across a load and a save', () => {
    seed({});
    const registry = new InMemoryProjectRegistry();
    build(registry).load();
    build(registry).save();
    expect('workerContext' in persisted()['proj-a']).toBe(false);
  });

  it('loads a hand-edited garbage value as {}', () => {
    seed({ workerContext: { reviewer: { level: 'tiny' }, architect: 7 } });
    const registry = new InMemoryProjectRegistry();
    build(registry).load();
    expect(registry.getOrCreate('proj-a').workerContext).toEqual({});
  });
});
