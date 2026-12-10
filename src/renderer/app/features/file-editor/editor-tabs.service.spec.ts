import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import type { FileReadResult, FileWriteResult } from '../../../../shared/domain/file-editor';
import { ElectronApiService } from '../../core/services/electron-api.service';
import { EditorTabsService } from './editor-tabs.service';

describe('EditorTabsService', () => {
  const api = {
    readFile: vi.fn<(p: string, f: string) => Promise<FileReadResult>>(),
    writeFile: vi.fn<(p: string, f: string, c: string, m: number) => Promise<FileWriteResult>>(),
  };
  let svc: EditorTabsService;

  const read = (content: string, mtimeMs: number): FileReadResult => ({ ok: true, content, mtimeMs });

  beforeEach(() => {
    api.readFile.mockReset();
    api.writeFile.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: ElectronApiService, useValue: api }] });
    svc = TestBed.inject(EditorTabsService);
  });

  it('open loads the content and activates the tab', async () => {
    api.readFile.mockResolvedValue(read('hola', 10));

    await svc.open('p', 'a.ts');

    expect(api.readFile).toHaveBeenCalledWith('p', 'a.ts');
    expect(svc.tabs()).toEqual([
      { project: 'p', path: 'a.ts', content: 'hola', savedContent: 'hola', mtimeMs: 10, conflict: false, error: null },
    ]);
    expect(svc.activeTab()?.path).toBe('a.ts');
  });

  it('open twice does not duplicate and does not reread', async () => {
    api.readFile.mockResolvedValue(read('x', 1));

    await svc.open('p', 'a.ts');
    await svc.open('p', 'b.ts');
    await svc.open('p', 'a.ts');

    expect(svc.tabs().map((t) => t.path)).toEqual(['a.ts', 'b.ts']);
    expect(api.readFile).toHaveBeenCalledTimes(2);
    expect(svc.activeTab()?.path).toBe('a.ts');
  });

  it('the same relative path in two projects is two tabs', async () => {
    api.readFile.mockResolvedValue(read('x', 1));

    await svc.open('p1', 'a.ts');
    await svc.open('p2', 'a.ts');

    expect(svc.tabs()).toHaveLength(2);
  });

  it('edit marks the tab dirty', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    await svc.open('p', 'a.ts');

    svc.edit('p', 'a.ts', 'ab');

    const tab = svc.tabs()[0]!;
    expect(tab.content).toBe('ab');
    expect(svc.dirty(tab)).toBe(true);
  });

  it('save writes with the expected mtime and refreshes savedContent and mtime', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    api.writeFile.mockResolvedValue({ ok: true, mtimeMs: 2 });
    await svc.open('p', 'a.ts');
    svc.edit('p', 'a.ts', 'ab');

    await svc.save('p', 'a.ts');

    expect(api.writeFile).toHaveBeenCalledWith('p', 'a.ts', 'ab', 1);
    const tab = svc.tabs()[0]!;
    expect(tab.savedContent).toBe('ab');
    expect(tab.mtimeMs).toBe(2);
    expect(svc.dirty(tab)).toBe(false);
  });

  it('save keeps what was typed while the write was in flight', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    let resolveWrite!: (r: FileWriteResult) => void;
    api.writeFile.mockReturnValue(new Promise((r) => (resolveWrite = r)));
    await svc.open('p', 'a.ts');
    svc.edit('p', 'a.ts', 'ab');

    const saving = svc.save('p', 'a.ts');
    svc.edit('p', 'a.ts', 'abc');
    resolveWrite({ ok: true, mtimeMs: 2 });
    await saving;

    const tab = svc.tabs()[0]!;
    expect(tab.content).toBe('abc');
    expect(tab.savedContent).toBe('ab');
    expect(svc.dirty(tab)).toBe(true);
  });

  it('a conflict keeps the user content and flags the tab', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    api.writeFile.mockResolvedValue({ ok: false, reason: 'conflict' });
    await svc.open('p', 'a.ts');
    svc.edit('p', 'a.ts', 'mine');

    await svc.save('p', 'a.ts');

    const tab = svc.tabs()[0]!;
    expect(tab.conflict).toBe(true);
    expect(tab.content).toBe('mine');
    expect(tab.savedContent).toBe('a');
  });

  it('keepMine rereads the mtime and saves the user content again', async () => {
    api.readFile.mockResolvedValueOnce(read('a', 1));
    api.writeFile.mockResolvedValueOnce({ ok: false, reason: 'conflict' });
    await svc.open('p', 'a.ts');
    svc.edit('p', 'a.ts', 'mine');
    await svc.save('p', 'a.ts');
    api.readFile.mockResolvedValueOnce(read('agent edit', 5));
    api.writeFile.mockResolvedValueOnce({ ok: true, mtimeMs: 6 });

    await svc.keepMine('p', 'a.ts');

    expect(api.writeFile).toHaveBeenLastCalledWith('p', 'a.ts', 'mine', 5);
    const tab = svc.tabs()[0]!;
    expect(tab.conflict).toBe(false);
    expect(tab.content).toBe('mine');
    expect(tab.savedContent).toBe('mine');
    expect(tab.mtimeMs).toBe(6);
  });

  it('a write to a file that no longer exists sets an error and never recreates it', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    api.writeFile.mockResolvedValue({ ok: false, reason: 'not_found' });
    await svc.open('p', 'a.ts');
    svc.edit('p', 'a.ts', 'mine');

    await svc.save('p', 'a.ts');

    const tab = svc.tabs()[0]!;
    expect(tab.error).toBe('not_found');
    expect(tab.content).toBe('mine');
  });

  it('reload discards the edits and takes the disk version', async () => {
    api.readFile.mockResolvedValueOnce(read('a', 1));
    await svc.open('p', 'a.ts');
    svc.edit('p', 'a.ts', 'mine');
    api.readFile.mockResolvedValueOnce(read('disk', 7));

    await svc.reload('p', 'a.ts');

    expect(svc.tabs()[0]).toEqual({
      project: 'p', path: 'a.ts', content: 'disk', savedContent: 'disk', mtimeMs: 7, conflict: false, error: null,
    });
  });

  it('close refuses a dirty tab unless forced', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    await svc.open('p', 'a.ts');
    svc.edit('p', 'a.ts', 'mine');

    expect(svc.close('p', 'a.ts')).toBe(false);
    expect(svc.tabs()).toHaveLength(1);
    expect(svc.close('p', 'a.ts', { force: true })).toBe(true);
    expect(svc.tabs()).toHaveLength(0);
    expect(svc.activeTab()).toBeNull();
  });

  it('closing the active tab activates a neighbour', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    await svc.open('p', 'a.ts');
    await svc.open('p', 'b.ts');

    svc.close('p', 'b.ts');

    expect(svc.activeTab()?.path).toBe('a.ts');
  });

  it('open of a binary or too large file opens no tab and records the reason', async () => {
    api.readFile.mockResolvedValueOnce({ ok: false, reason: 'binary' });
    await svc.open('p', 'a.png');
    expect(svc.tabs()).toHaveLength(0);
    expect(svc.openError()).toEqual({ path: 'a.png', reason: 'binary' });

    api.readFile.mockResolvedValueOnce({ ok: false, reason: 'too_large' });
    await svc.open('p', 'big.log');
    expect(svc.tabs()).toHaveLength(0);
    expect(svc.openError()).toEqual({ path: 'big.log', reason: 'too_large' });
  });

  it('a successful open clears the previous open error', async () => {
    api.readFile.mockResolvedValueOnce({ ok: false, reason: 'binary' });
    await svc.open('p', 'a.png');
    api.readFile.mockResolvedValueOnce(read('x', 1));

    await svc.open('p', 'a.ts');

    expect(svc.openError()).toBeNull();
  });

  it('focusRequest bumps on every successful open, including an already open tab, never on failure', async () => {
    api.readFile.mockResolvedValueOnce(read('x', 1));
    await svc.open('p', 'a.ts');
    expect(svc.focusRequest()).toBe(1);

    await svc.open('p', 'a.ts');
    expect(svc.focusRequest()).toBe(2);

    api.readFile.mockResolvedValueOnce({ ok: false, reason: 'binary' });
    await svc.open('p', 'b.png');
    expect(svc.focusRequest()).toBe(2);
  });

  it('savedCount bumps after a successful save only', async () => {
    api.readFile.mockResolvedValue(read('a', 1));
    await svc.open('p', 'a.ts');
    api.writeFile.mockResolvedValueOnce({ ok: false, reason: 'conflict' });
    await svc.save('p', 'a.ts');
    expect(svc.savedCount()).toBe(0);

    api.writeFile.mockResolvedValueOnce({ ok: true, mtimeMs: 2 });
    await svc.save('p', 'a.ts');
    expect(svc.savedCount()).toBe(1);
  });

  it('two concurrent opens of the same file (double click) create one tab and read once', async () => {
    let resolveRead!: (r: FileReadResult) => void;
    api.readFile.mockReturnValue(new Promise((r) => (resolveRead = r)));

    const first = svc.open('p', 'a.ts');
    const second = svc.open('p', 'a.ts');
    resolveRead(read('x', 1));
    await Promise.all([first, second]);

    expect(svc.tabs()).toHaveLength(1);
    expect(api.readFile).toHaveBeenCalledTimes(1);
    expect(svc.activeTab()?.path).toBe('a.ts');
  });
});
