import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ConfigRepository } from '../../../shared/ports';
import { FILE_EDITOR_MAX_BYTES } from '../../../../shared/domain/file-editor';
import { FsFileEditor } from './fs-file-editor';

describe('FsFileEditor', () => {
  let tmp: string;
  let workspace: string;
  let project: string;
  let outside: string;
  let deviaDir: string;
  let editor: FsFileEditor;

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devia-fe-')));
    workspace = path.join(tmp, 'ws');
    project = path.join(workspace, 'proj');
    outside = path.join(tmp, 'outside');
    fs.mkdirSync(project, { recursive: true });
    fs.mkdirSync(outside);
    deviaDir = path.join(tmp, 'devia');
    fs.mkdirSync(path.join(deviaDir, 'worktrees', 'proj', 'sess1'), { recursive: true });
    const config = {
      get: () => ({ workspaceRoot: workspace }),
      deviaDir: () => deviaDir,
    } as unknown as ConfigRepository;
    editor = new FsFileEditor(config);
  });

  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('read returns content and mtime', async () => {
    fs.writeFileSync(path.join(project, 'a.txt'), 'hola');
    const res = await editor.read('proj', 'a.txt');
    expect(res).toEqual({
      ok: true,
      content: 'hola',
      mtimeMs: fs.statSync(path.join(project, 'a.txt')).mtimeMs,
    });
  });

  it('read of an empty file is ok', async () => {
    fs.writeFileSync(path.join(project, 'empty.txt'), '');
    const res = await editor.read('proj', 'empty.txt');
    expect(res.ok && res.content).toBe('');
  });

  it('read rejects ../ traversal and absolute paths as outside', async () => {
    fs.writeFileSync(path.join(workspace, 'secret.txt'), 'x');
    expect(await editor.read('proj', '../secret.txt')).toEqual({ ok: false, reason: 'outside' });
    expect(await editor.read('proj', path.join(workspace, 'secret.txt'))).toEqual({
      ok: false,
      reason: 'outside',
    });
  });

  it('read rejects a symlink that points outside the project', async () => {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(project, 'link.txt'));
    expect(await editor.read('proj', 'link.txt')).toEqual({ ok: false, reason: 'outside' });
  });

  it('read rejects a project name that escapes the workspace', async () => {
    expect(await editor.read('../outside', 'a.txt')).toEqual({ ok: false, reason: 'outside' });
  });

  it('read rejects binary files', async () => {
    fs.writeFileSync(path.join(project, 'b.bin'), Buffer.from([0x61, 0x00, 0x62]));
    expect(await editor.read('proj', 'b.bin')).toEqual({ ok: false, reason: 'binary' });
  });

  it('read rejects files over the size limit', async () => {
    fs.writeFileSync(path.join(project, 'big.txt'), 'a'.repeat(FILE_EDITOR_MAX_BYTES + 1));
    expect(await editor.read('proj', 'big.txt')).toEqual({ ok: false, reason: 'too_large' });
  });

  it('read of a missing file is not_found', async () => {
    expect(await editor.read('proj', 'nope.txt')).toEqual({ ok: false, reason: 'not_found' });
  });

  it('write with a different mtime is a conflict and leaves the file untouched', async () => {
    const file = path.join(project, 'a.txt');
    fs.writeFileSync(file, 'disk');
    const res = await editor.write('proj', 'a.txt', 'mine', 1);
    expect(res).toEqual({ ok: false, reason: 'conflict' });
    expect(fs.readFileSync(file, 'utf8')).toBe('disk');
  });

  it('write succeeds with the right mtime, keeps CRLF and returns the new mtime', async () => {
    const file = path.join(project, 'a.txt');
    fs.writeFileSync(file, 'one\r\ntwo\r\n');
    const read = await editor.read('proj', 'a.txt');
    if (!read.ok) throw new Error('read failed');
    const res = await editor.write('proj', 'a.txt', 'one\r\ntwo\r\nthree\r\n', read.mtimeMs);
    expect(res.ok).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('one\r\ntwo\r\nthree\r\n');
    if (res.ok) expect(res.mtimeMs).toBe(fs.statSync(file).mtimeMs);
  });

  it('write to a deleted file is not_found and does not recreate it', async () => {
    const file = path.join(project, 'gone.txt');
    expect(await editor.write('proj', 'gone.txt', 'x', 1)).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(fs.existsSync(file)).toBe(false);
  });

  it('write rejects paths outside the project and symlinks that leave it', async () => {
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'orig');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(project, 'link.txt'));
    expect(await editor.write('proj', '../x.txt', 'x', 1)).toEqual({ ok: false, reason: 'outside' });
    expect(await editor.write('proj', 'link.txt', 'pwned', 1)).toEqual({
      ok: false,
      reason: 'outside',
    });
    expect(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8')).toBe('orig');
  });

  it('write rejects content over the size limit', async () => {
    const file = path.join(project, 'a.txt');
    fs.writeFileSync(file, 'x');
    const { mtimeMs } = fs.statSync(file);
    const res = await editor.write('proj', 'a.txt', 'a'.repeat(FILE_EDITOR_MAX_BYTES + 1), mtimeMs);
    expect(res).toEqual({ ok: false, reason: 'too_large' });
  });

  it('write is atomic: no temp file left behind', async () => {
    const file = path.join(project, 'a.txt');
    fs.writeFileSync(file, 'x');
    const { mtimeMs } = fs.statSync(file);
    await editor.write('proj', 'a.txt', 'y', mtimeMs);
    expect(fs.readdirSync(project)).toEqual(['a.txt']);
  });

  it('a session worktree under <deviaDir>/worktrees is editable (split panes live outside the workspace)', async () => {
    const wt = path.join(deviaDir, 'worktrees', 'proj', 'sess1');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'wt');

    const read = await editor.read(wt, 'a.txt');
    expect(read.ok && read.content).toBe('wt');
    if (!read.ok) throw new Error('read failed');
    const res = await editor.write(wt, 'a.txt', 'wt2', read.mtimeMs);
    expect(res.ok).toBe(true);
    expect(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8')).toBe('wt2');
  });

  it('an absolute project that is neither in the workspace nor a session worktree is outside', async () => {
    fs.writeFileSync(path.join(outside, 'x.txt'), 'x');
    expect(await editor.read(outside, 'x.txt')).toEqual({ ok: false, reason: 'outside' });
    expect(await editor.read(path.join(deviaDir, 'worktrees', '..'), 'x.txt')).toEqual({ ok: false, reason: 'outside' });
  });
});
