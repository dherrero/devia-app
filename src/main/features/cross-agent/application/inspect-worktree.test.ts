import { describe, expect, it } from 'vitest';

import type { GitResult, GitRunner } from '../infrastructure/git-runner';
import { DEVIA_WRITTEN_PATHS, inspectWorktree } from './inspect-worktree';

function git(statusOut: string, head = 'abc123'): GitRunner & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    run: (_cwd, args): GitResult => {
      calls.push([...args]);
      if (args[0] === 'rev-parse') return { ok: true, stdout: head, stderr: '' };
      if (args[0] === 'status') return { ok: true, stdout: statusOut, stderr: '' };
      return { ok: false, stdout: '', stderr: '' };
    },
  };
}

describe('inspectWorktree', () => {
  it('reports HEAD and a clean tree', () => {
    expect(inspectWorktree(git(''), '/wt')).toEqual({ head: 'abc123', dirty: false });
  });

  it('reports a change in a tracked file', () => {
    expect(inspectWorktree(git(' M src/a.ts'), '/wt').dirty).toBe(true);
  });

  it('asks git to ignore untracked files: a build, a test run or the launcher can leave them without touching the work', () => {
    const g = git('');
    inspectWorktree(g, '/wt');
    const status = g.calls.find((a) => a[0] === 'status') ?? [];
    expect(status).toContain('--porcelain');
    expect(status).toContain('--untracked-files=no');
  });

  it('excludes the config files Devia itself writes into an agent worktree at launch (first real dual review: codex looked "modified")', () => {
    const g = git('');
    inspectWorktree(g, '/wt');
    const status = g.calls.find((a) => a[0] === 'status') ?? [];
    for (const path of ['opencode.json', '.mcp.json', '.codex', '.gemini', '.cursor', '.qwen', '.pi', '.claude/settings.local.json']) {
      expect(DEVIA_WRITTEN_PATHS).toContain(path);
      expect(status).toContain(`:(exclude)${path}`);
    }
    // the pathspec list starts after `--` and includes the whole tree
    expect(status.slice(status.indexOf('--'))[1]).toBe('.');
  });

  it('is null for the head when git cannot say', () => {
    const failing: GitRunner = { run: () => ({ ok: false, stdout: '', stderr: 'x' }) };
    expect(inspectWorktree(failing, '/wt').head).toBeNull();
  });
});
