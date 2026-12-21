import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { parseKanbanExport } from '../../../../shared/domain/kanban-export';
import { KanbanStore } from '../kanban/infrastructure/kanban-store';
import { KanbanUseCase } from '../kanban/application/kanban.use-case';
import { exportKanban, importKanban, type FileDialogs } from './kanban-transfer';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-ktransfer-'));
  const store = new KanbanStore(() => path.join(root, 'devia'));
  const useCase = new KanbanUseCase(store);
  const out = path.join(root, 'out.json');
  const dialogs: FileDialogs = {
    saveFile: vi.fn(async () => out),
    openFile: vi.fn(async () => out),
  };
  return {
    root,
    out,
    store,
    useCase,
    dialogs,
    deps: (maxBytes?: number) => ({ store, useCase, dialogs, ...(maxBytes !== undefined && { maxBytes }) }),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

describe('kanban export/import over the file dialogs (S-97)', () => {
  let fx: ReturnType<typeof setup>;
  beforeEach(() => { fx = setup(); });
  afterEach(() => fx.cleanup());

  function seed(project: string) {
    const s1 = fx.useCase.createSpec(project, 'uno', '');
    const s2 = fx.useCase.createSpec(project, 'dos', '');
    fx.useCase.createTask(project, s1.id, 'A', '');
    fx.useCase.createTask(project, s2.id, 'B', '');
    return { s1, s2 };
  }

  it('exports to the path the save dialog returns, as a valid export file', async () => {
    seed('/p/src');
    const res = await exportKanban(fx.deps(), '/p/src');
    expect(res).toMatchObject({ ok: true, path: fx.out, specs: 2, tasks: 2, droppedDependencies: 0 });
    const parsed = parseKanbanExport(JSON.parse(fs.readFileSync(fx.out, 'utf8')));
    expect(parsed.ok).toBe(true);
    const suggested = vi.mocked(fx.dialogs.saveFile).mock.calls[0]![0].defaultName;
    expect(suggested).toMatch(/^kanban-src-\d{4}-\d{2}-\d{2}\.json$/);
  });

  it('exports only the selected specs', async () => {
    const { s2 } = seed('/p/src');
    const res = await exportKanban(fx.deps(), '/p/src', [s2.id]);
    expect(res).toMatchObject({ ok: true, specs: 1, tasks: 1 });
  });

  it('an empty selection errors before opening any dialog', async () => {
    seed('/p/src');
    expect(await exportKanban(fx.deps(), '/p/src', [])).toEqual({ ok: false, error: 'nothing_selected' });
    expect(fx.dialogs.saveFile).not.toHaveBeenCalled();
  });

  it('cancelling the save dialog writes nothing', async () => {
    seed('/p/src');
    vi.mocked(fx.dialogs.saveFile).mockResolvedValueOnce(null);
    expect(await exportKanban(fx.deps(), '/p/src')).toEqual({ ok: false, error: 'cancelled' });
    expect(fs.existsSync(fx.out)).toBe(false);
  });

  it('round-trips: export from one project, import into another', async () => {
    seed('/p/src');
    await exportKanban(fx.deps(), '/p/src');
    const res = await importKanban(fx.deps(), '/p/dst');
    expect(res.ok && res.summary.tasks.created).toBe(2);
    expect(fx.store.load('/p/dst').tasks).toHaveLength(2);
  });

  it('cancelling the open dialog leaves the board alone', async () => {
    vi.mocked(fx.dialogs.openFile).mockResolvedValueOnce(null);
    expect(await importKanban(fx.deps(), '/p/dst')).toEqual({ ok: false, error: 'cancelled' });
    expect(fx.store.load('/p/dst').tasks).toHaveLength(0);
  });

  it('refuses a file over the size cap', async () => {
    seed('/p/src');
    await exportKanban(fx.deps(), '/p/src');
    expect(await importKanban(fx.deps(5), '/p/dst')).toEqual({ ok: false, error: 'too_large' });
  });

  it('reports non-JSON and non-export files without touching the board', async () => {
    fs.writeFileSync(fx.out, 'not json at all');
    expect(await importKanban(fx.deps(), '/p/dst')).toEqual({ ok: false, error: 'malformed' });
    fs.writeFileSync(fx.out, JSON.stringify({ hello: 'world' }));
    expect(await importKanban(fx.deps(), '/p/dst')).toEqual({ ok: false, error: 'not_an_export' });
    expect(fx.store.load('/p/dst').specs).toHaveLength(0);
  });

  it('applies the import inside the quiet wrapper (no notification flood for imported done/blocked tasks)', async () => {
    seed('/p/src');
    await exportKanban(fx.deps(), '/p/src');
    const calls: string[] = [];
    const quiet = <T>(abs: string, fn: () => T): T => {
      calls.push(`enter:${abs}`);
      const out = fn();
      calls.push('leave');
      return out;
    };
    const onChange = vi.fn(() => calls.push('changed'));
    const useCase = new KanbanUseCase(fx.store, { onChange });
    const res = await importKanban({ ...fx.deps(), useCase, quiet }, '/p/dst');
    expect(res.ok).toBe(true);
    expect(calls).toEqual(['enter:/p/dst', 'changed', 'leave']);
  });
});
