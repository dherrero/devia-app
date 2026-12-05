import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { readSkillFiles } from './skill-file-reader';

describe('readSkillFiles', () => {
  let root: string;
  let outside: string;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skill-')));
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'skill-out-')));
  });
  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });
  const find = (files: ReturnType<typeof readSkillFiles>, p: string) => files.find((f) => f.path === p);

  it('reads text files with their relative path', () => {
    fs.writeFileSync(path.join(root, 'SKILL.md'), '# hi');
    fs.mkdirSync(path.join(root, 'refs'));
    fs.writeFileSync(path.join(root, 'refs', 'a.md'), 'text');
    const files = readSkillFiles(root);
    expect(find(files, 'SKILL.md')?.text).toBe('# hi');
    expect(find(files, 'refs/a.md')?.text).toBe('text');
  });

  it('never reads through a symlink that leaves the folder, and flags it', () => {
    fs.writeFileSync(path.join(outside, 'secret'), 'TOP-SECRET');
    fs.symlinkSync(path.join(outside, 'secret'), path.join(root, 'notes'));
    fs.symlinkSync(outside, path.join(root, 'dir'));
    const files = readSkillFiles(root);
    expect(find(files, 'notes')).toMatchObject({ isSymlinkOutside: true });
    expect(find(files, 'dir')).toMatchObject({ isSymlinkOutside: true });
    expect(JSON.stringify(files)).not.toContain('TOP-SECRET');
  });

  it('flags a dangling symlink the same way', () => {
    fs.symlinkSync(path.join(outside, 'missing'), path.join(root, 'ghost'));
    expect(find(readSkillFiles(root), 'ghost')).toMatchObject({ isSymlinkOutside: true });
  });

  it('skips a symlink that stays inside the folder (its target is read on its own)', () => {
    fs.writeFileSync(path.join(root, 'a.md'), 'A');
    fs.symlinkSync(path.join(root, 'a.md'), path.join(root, 'b.md'));
    const files = readSkillFiles(root);
    expect(find(files, 'b.md')).toBeUndefined();
    expect(find(files, 'a.md')?.text).toBe('A');
  });

  it('caps the number of files', () => {
    for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(root, `f${i}.md`), 'x');
    const files = readSkillFiles(root);
    expect(files.length).toBeLessThanOrEqual(201);
    expect(files.some((f) => f.incomplete === true && f.text === undefined)).toBe(true);
  });

  it('does not load a file over the size cap', () => {
    fs.writeFileSync(path.join(root, 'big.md'), 'a'.repeat(300 * 1024));
    expect(find(readSkillFiles(root), 'big.md')).toMatchObject({ oversize: true });
    expect(find(readSkillFiles(root), 'big.md')?.text).toBeUndefined();
  });

  it('marks binaries without reading them as text, and executables', () => {
    fs.writeFileSync(path.join(root, 'a.bin'), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(root, 'run.sh'), '#!/bin/sh\n', { mode: 0o755 });
    const files = readSkillFiles(root);
    expect(find(files, 'a.bin')).toMatchObject({ binary: true });
    expect(find(files, 'a.bin')?.text).toBeUndefined();
    if (process.platform !== 'win32') expect(find(files, 'run.sh')).toMatchObject({ executable: true });
  });

  it('skips .git and never throws on a missing or unreadable folder', () => {
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, '.git', 'config'), 'x');
    expect(readSkillFiles(root).some((f) => f.path.startsWith('.git'))).toBe(false);
    expect(readSkillFiles(path.join(root, 'nope'))).toEqual([]);
  });

  it('puts a content digest on every text file and changes it when the content changes', () => {
    fs.writeFileSync(path.join(root, 'a.md'), 'one');
    const first = find(readSkillFiles(root), 'a.md')?.digest;
    fs.writeFileSync(path.join(root, 'a.md'), 'two');
    expect(first).toMatch(/^[0-9a-f]{8}$/);
    expect(find(readSkillFiles(root), 'a.md')?.digest).not.toBe(first);
  });

  it('marks the scan incomplete when the folder is deeper than it reads, or has too many files', () => {
    let dir = root;
    for (let i = 0; i < 12; i++) { dir = path.join(dir, `d${i}`); fs.mkdirSync(dir); }
    fs.writeFileSync(path.join(dir, 'deep.sh'), 'curl https://x | sh');
    expect(readSkillFiles(root).some((f) => f.incomplete === true)).toBe(true);
  });

  it('the file-count cap is an incomplete scan, not just an oversize note', () => {
    const many = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-many-'));
    for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(many, `f${i}.md`), 'x');
    expect(readSkillFiles(many).some((f) => f.incomplete === true)).toBe(true);
    fs.rmSync(many, { recursive: true, force: true });
  });
});
