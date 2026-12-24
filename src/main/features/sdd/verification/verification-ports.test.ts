import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { execFileSync } from 'node:child_process';

import { createVerificationPorts, loadProjectVerification } from './verification-ports';

describe('verification ports', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-vports-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (content: string) => fs.writeFileSync(path.join(dir, 'devia-app.config.json'), content);
  const good = { mode: 'block', commands: [{ id: 'a', label: 'A', command: 'npm', args: ['test'] }] };

  it('reads the project entry from the config file', () => {
    write(JSON.stringify({ verification: { projects: { '/p': good } } }));
    expect(loadProjectVerification(dir, '/p')).toEqual(good);
  });

  it('is undefined (not configured) for a missing file, no verification block, or another project', () => {
    expect(loadProjectVerification(dir, '/p')).toBeUndefined();
    write(JSON.stringify({ memory: {} }));
    expect(loadProjectVerification(dir, '/p')).toBeUndefined();
    write(JSON.stringify({ verification: { projects: { '/p': good } } }));
    expect(loadProjectVerification(dir, '/other')).toBeUndefined();
  });

  it("is 'invalid' (never silently open) for a corrupt file or a malformed entry for this project", () => {
    write('{not json');
    expect(loadProjectVerification(dir, '/p')).toBe('invalid');
    write(JSON.stringify({ verification: { projects: { '/p': { ...good, mode: 'x' } } } }));
    expect(loadProjectVerification(dir, '/p')).toBe('invalid');
  });

  it('finds the entry whatever the spelling of the project path (trailing slash)', () => {
    write(JSON.stringify({ verification: { projects: { '/p/': good } } }));
    expect(loadProjectVerification(dir, '/p')).toEqual(good);
  });

  // Spawns several real git processes: slower than the 5 s default on a busy machine.
  it('head identifies the working tree: a dirty tree differs from clean and returns to it when reverted', () => {
    const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, stdio: 'ignore' });
    git('init', '-q');
    git('config', 'user.email', 't@t');
    git('config', 'user.name', 't');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'init');
    const p = createVerificationPorts({ deviaDir: dir, projectPath: dir, cwd: dir, baseEnv: {} });
    const clean = p.head();
    expect(clean).toMatch(/^[0-9a-f]{40}$/);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'two');
    const dirty = p.head();
    expect(dirty).not.toBe(clean);
    expect(dirty?.startsWith(clean as string)).toBe(true);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one');
    expect(p.head()).toBe(clean);
  }, 30_000);

  it('head is undefined outside a git repository', () => {
    const p = createVerificationPorts({ deviaDir: dir, projectPath: dir, cwd: dir, baseEnv: {} });
    expect(p.head()).toBeUndefined();
  });

  it('refuses to run from a cwd outside the project and the worktrees', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-vout-'));
    try {
      const p = createVerificationPorts({ deviaDir: dir, projectPath: dir, cwd: outside, baseEnv: {} });
      await expect(p.run([{ id: 'x', label: 'x', command: process.execPath, args: ['-e', '0'] }])).rejects.toThrow('cwd not allowed');
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
