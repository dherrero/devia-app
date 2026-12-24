import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { treeIdentity } from './tree-identity';

describe('treeIdentity', () => {
  let dir: string;
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-tree-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is undefined outside a git repository', () => {
    expect(treeIdentity(dir)).toBeUndefined();
  });

  // Spawns several real git processes: slower than the 5 s default on a busy machine.
  it('is the HEAD sha for a clean tree, differs when dirty, and returns when reverted', () => {
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'init');
    const clean = treeIdentity(dir);
    expect(clean).toMatch(/^[0-9a-f]{40}$/);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'two');
    const dirty = treeIdentity(dir);
    expect(dirty).toMatch(/^[0-9a-f]{40}\+[0-9a-f]{12}$/);
    expect(dirty?.startsWith(clean as string)).toBe(true);
    fs.writeFileSync(path.join(dir, 'b.txt'), 'untracked');
    expect(treeIdentity(dir)).not.toBe(dirty);
    fs.rmSync(path.join(dir, 'b.txt'));
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one');
    expect(treeIdentity(dir)).toBe(clean);
  }, 30_000);
});
