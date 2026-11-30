import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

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

  it('returns undefined for a missing file, a corrupt file, another project or a malformed entry', () => {
    expect(loadProjectVerification(dir, '/p')).toBeUndefined();
    write('{not json');
    expect(loadProjectVerification(dir, '/p')).toBeUndefined();
    write(JSON.stringify({ verification: { projects: { '/p': good } } }));
    expect(loadProjectVerification(dir, '/other')).toBeUndefined();
    write(JSON.stringify({ verification: { projects: { '/p': { ...good, mode: 'x' } } } }));
    expect(loadProjectVerification(dir, '/p')).toBeUndefined();
  });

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
