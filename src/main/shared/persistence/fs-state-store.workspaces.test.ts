/** S-108: two workspaces may both hold an "app"; their state must not mix. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FsStateStore } from './fs-state-store';
import { InMemoryProjectRegistry } from '../../features/claude-runner/infrastructure/in-memory-project-registry';
import { InMemoryPinnedStore } from '../../features/pinned-projects';

describe('FsStateStore across workspaces', () => {
  let tmp: string;
  let root: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'state-ws-'));
    for (const ws of ['a', 'b']) fs.mkdirSync(path.join(tmp, ws, 'app'), { recursive: true });
    root = path.join(tmp, 'a');
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const build = () => {
    const registry = new InMemoryProjectRegistry();
    const pinned = new InMemoryPinnedStore();
    const store = new FsStateStore({
      config: { get: () => ({ workspaceRoot: root }), deviaDir: () => tmp } as never,
      registry, pinned, sessions: { isValidSessionId: (id: unknown) => typeof id === 'string' } as never,
    });
    return { registry, pinned, store };
  };

  it('keeps each one apart, across restarts', () => {
    const a = path.join(tmp, 'a');
    const b = path.join(tmp, 'b');
    const { registry, pinned, store } = build();
    registry.getOrCreate('app').activeSessionId = 'in-a';
    pinned.set(['app']);

    root = b;
    store.switchWorkspace(a, b);
    expect(registry.paths()).toEqual([]);
    expect(pinned.list()).toEqual([]);
    registry.getOrCreate('app').activeSessionId = 'in-b';
    store.save();

    const restarted = build();
    restarted.store.load();
    expect(restarted.registry.find('app')?.activeSessionId).toBe('in-b');
    root = a;
    restarted.store.switchWorkspace(b, a);
    expect(restarted.registry.find('app')?.activeSessionId).toBe('in-a');
    expect(restarted.pinned.list()).toEqual(['app']);
  });
});
