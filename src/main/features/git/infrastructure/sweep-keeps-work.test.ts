import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { sweepOrphans } from './worktree-lifecycle';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

describe('sweepOrphans never destroys work (real git, Z4-2)', () => {
  let root: string;
  let repo: string;
  let deviaDir: string;
  let worktree: string;

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devia-sweep-work-')));
    repo = path.join(root, 'repo');
    deviaDir = path.join(root, 'devia');
    worktree = path.join(deviaDir, 'worktrees', 'repo', 'aaaaaaaa-0000-0000-0000-000000000001');
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 't@t.t');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'commit.gpgsign', 'false');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'base');
    git(repo, 'worktree', 'add', '-q', '-b', 'devia/session-aaaaaaaa', worktree, 'main');
  });

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const sweep = (): string[] => sweepOrphans(deviaDir).swept;

  it('removes a clean worktree', () => {
    expect(sweep()).toEqual([worktree]);
    expect(fs.existsSync(worktree)).toBe(false);
  });

  it('keeps a worktree with a modified tracked file', () => {
    fs.writeFileSync(path.join(worktree, 'a.txt'), 'changed\n');
    expect(sweep()).toEqual([]);
    expect(fs.readFileSync(path.join(worktree, 'a.txt'), 'utf8')).toBe('changed\n');
  });

  it('keeps a worktree with an untracked file, even when the repo hides untracked files', () => {
    git(repo, 'config', 'status.showUntrackedFiles', 'no');
    fs.writeFileSync(path.join(worktree, 'new.txt'), 'x\n');
    expect(sweep()).toEqual([]);
    expect(fs.existsSync(path.join(worktree, 'new.txt'))).toBe(true);
  });

  it('removes a worktree whose only untracked files are the ones Devia writes', () => {
    fs.writeFileSync(path.join(worktree, '.mcp.json'), '{}');
    fs.mkdirSync(path.join(worktree, '.claude'));
    fs.writeFileSync(path.join(worktree, '.claude', 'settings.local.json'), '{}');
    expect(sweep()).toEqual([worktree]);
  });

  it('keeps a folder git cannot read (base repository moved away)', () => {
    fs.writeFileSync(path.join(worktree, 'new.txt'), 'x\n');
    fs.renameSync(repo, `${repo}-moved`);
    expect(sweep()).toEqual([]);
    expect(fs.existsSync(path.join(worktree, 'new.txt'))).toBe(true);
  });
});
