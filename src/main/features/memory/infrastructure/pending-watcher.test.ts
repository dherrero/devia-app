import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { PendingStore } from './pending-store';
import { PendingWatcher } from './pending-watcher';

describe('PendingWatcher (S-73)', () => {
  let dir: string;
  let store: PendingStore;
  let seen: Array<{ scope: string }>;
  let watcher: PendingWatcher;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-watch-'));
    store = new PendingStore(() => dir);
    seen = [];
    watcher = new PendingWatcher(() => dir, (e) => seen.push(e));
  });
  afterEach(() => { watcher.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const add = (scope: 'project' | 'personal', title: string) =>
    store.add(scope, scope === 'personal' ? undefined : '/p', { scope, title, content: 'c' });

  it('the first look is a baseline and reports nothing', () => {
    add('project', 'old');
    watcher.tick();
    expect(seen).toEqual([]);
  });

  it('reports a project proposal written by another process, once', () => {
    watcher.tick();
    add('project', 'a');
    watcher.tick();
    watcher.tick();
    expect(seen).toEqual([{ scope: 'project' }]);
  });

  it('reports the personal scope too, and a removal', () => {
    watcher.tick();
    add('personal', 'g');
    watcher.tick();
    store.remove('personal', undefined, ['prop-1']);
    watcher.tick();
    expect(seen.map((e) => e.scope)).toEqual(['personal', 'personal']);
  });

  it('survives a missing or unreadable directory', () => {
    fs.rmSync(dir, { recursive: true, force: true });
    expect(() => watcher.tick()).not.toThrow();
    expect(seen).toEqual([]);
  });
});
