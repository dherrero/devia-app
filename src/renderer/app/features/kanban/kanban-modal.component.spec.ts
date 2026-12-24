/**
 * Kanban board shell: Esc closes it (T-635) and the empty state does not promise
 * a control it does not have nor leave a blank band under the header (T-635/T-694).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { computed, signal } from '@angular/core';
import { of } from 'rxjs';
import { Dialog } from '@angular/cdk/dialog';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DialogRef, DialogService } from '@devia/ui';
import { KanbanModalComponent } from './kanban-modal.component';
import { AppStateService } from '../../core/services/app-state.service';
import { ElectronApiService } from '../../core/services/electron-api.service';
import { ToastService } from '../../core/services/toast.service';
import { KanbanStateService } from './services/kanban-state.service';
import { activeBoard } from './utils/kanban-filters';
import type { KanbanBoardView } from '../../../types/devia';

describe('KanbanModalComponent shell (T-635, T-694)', () => {
  const close = vi.fn();
  const board = signal<unknown>(null);

  function mount() {
    const fixture = TestBed.createComponent(KanbanModalComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => {
    close.mockClear();
    board.set(null);
    document.querySelectorAll('.cdk-overlay-pane').forEach((n) => n.remove());
    TestBed.configureTestingModule({
      imports: [KanbanModalComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: { selectedProject: signal('tienda-qa'), isRunning: () => false } },
        { provide: ElectronApiService, useValue: {} },
        { provide: KanbanStateService, useValue: { board, fullBoard: board, loadBoard: vi.fn(), isPlanning: () => false } },
        { provide: Dialog, useValue: { open: vi.fn() } },
        { provide: DialogService, useValue: {} },
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: DialogRef, useValue: { close } },
      ],
    });
  });

  it('closes on Esc', () => {
    mount();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not close on Esc while another dialog is stacked on top of it', () => {
    mount();
    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    document.body.appendChild(pane);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).not.toHaveBeenCalled();
  });

  it('closes on Esc when the board is itself hosted in an overlay pane (dialog-opened)', () => {
    const fixture = TestBed.createComponent(KanbanModalComponent);
    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    document.body.appendChild(pane);
    pane.appendChild(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('backs out of the create form first, then closes', () => {
    const fixture = mount();
    fixture.componentInstance.creating.set(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(fixture.componentInstance.creating()).toBe(false);
    expect(close).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('leaves no empty toolbar band under the header', () => {
    const fixture = mount();
    expect((fixture.nativeElement as HTMLElement).querySelector('.dsk-toolbar')).toBeNull();
  });
  describe('opens on the in-progress spec (S-65)', () => {
    const spec = (id: string) => ({ id, title: id, description: '', createdAt: 1 });
    const task = (id: string, specId: string, column: string) => ({
      id, specId, title: id, column, dependsOn: [], sortIndex: 0, unreadCount: 0, subagentNames: [], hasCommit: false,
    });
    const boardOf = (tasks: unknown[]) => ({ specs: [spec('S-1'), spec('S-2')], tasks });

    it('preselects the single spec with an in-progress task', () => {
      board.set(boardOf([task('T-1', 'S-2', 'in_progress'), task('T-2', 'S-1', 'todo')]));
      expect(mount().componentInstance.specFilter()).toBe('S-2');
    });

    it('stays on the global view with no spec in progress', () => {
      board.set(boardOf([task('T-1', 'S-1', 'todo')]));
      expect(mount().componentInstance.specFilter()).toBe('');
    });

    it('stays on the global view when several specs are in progress', () => {
      board.set(boardOf([task('T-1', 'S-1', 'in_progress'), task('T-2', 'S-2', 'in_progress')]));
      expect(mount().componentInstance.specFilter()).toBe('');
    });

    it('applies once the board arrives after opening', () => {
      const fixture = mount();
      expect(fixture.componentInstance.specFilter()).toBe('');
      board.set(boardOf([task('T-1', 'S-1', 'in_progress')]));
      fixture.detectChanges();
      expect(fixture.componentInstance.specFilter()).toBe('S-1');
    });

    it('does not override the user choice on later board changes', () => {
      board.set(boardOf([task('T-1', 'S-1', 'in_progress')]));
      const fixture = mount();
      fixture.componentInstance.specFilter.set('');
      board.set(boardOf([task('T-1', 'S-1', 'in_progress'), task('T-2', 'S-1', 'todo')]));
      fixture.detectChanges();
      expect(fixture.componentInstance.specFilter()).toBe('');
    });
  });
});

describe('KanbanModalComponent export / import (S-97)', () => {
  const board = signal<unknown>(null);
  const toastShow = vi.fn();
  const exportKanban = vi.fn();
  const importKanban = vi.fn();
  const dialogOpen = vi.fn();
  const spec = (id: string) => ({ id, uuid: `u-${id}`, title: id, description: '', createdAt: 1, updatedAt: 1 });

  function mount() {
    const fixture = TestBed.createComponent(KanbanModalComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  /** The selector dialog answers with these ids (undefined = dismissed). */
  function dialogAnswers(ids: string[] | undefined) {
    dialogOpen.mockReturnValue({ closed: of(ids) });
  }

  beforeEach(() => {
    for (const m of [toastShow, exportKanban, importKanban, dialogOpen]) m.mockReset();
    board.set({ specs: [spec('S-1'), spec('S-2')], tasks: [] });
    document.querySelectorAll('.cdk-overlay-pane').forEach((n) => n.remove());
    TestBed.configureTestingModule({
      imports: [KanbanModalComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: { selectedProject: signal('tienda-qa'), isRunning: () => false } },
        { provide: ElectronApiService, useValue: { kanbanExport: exportKanban, kanbanImport: importKanban } },
        { provide: KanbanStateService, useValue: { board, fullBoard: board, loadBoard: vi.fn(), isPlanning: () => false } },
        { provide: Dialog, useValue: { open: dialogOpen } },
        { provide: DialogService, useValue: {} },
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
        { provide: ToastService, useValue: { show: toastShow } },
        { provide: DialogRef, useValue: { close: vi.fn() } },
      ],
    });
  });

  it('exports every spec when all are selected (no spec filter, so archived ones come too)', async () => {
    dialogAnswers(['S-1', 'S-2']);
    exportKanban.mockResolvedValue({ ok: true, path: '/x.json', specs: 2, tasks: 4, droppedDependencies: 0 });
    await mount().exportBoard();
    expect(exportKanban).toHaveBeenCalledWith('tienda-qa', undefined);
    expect(toastShow).toHaveBeenCalledWith(expect.stringContaining('sdd.export_done'), { kind: 'success' });
  });

  it('exports only the picked specs', async () => {
    dialogAnswers(['S-2']);
    exportKanban.mockResolvedValue({ ok: true, path: '/x.json', specs: 1, tasks: 1, droppedDependencies: 0 });
    await mount().exportBoard();
    expect(exportKanban).toHaveBeenCalledWith('tienda-qa', ['S-2']);
  });

  it('warns when dependencies had to be dropped', async () => {
    dialogAnswers(['S-2']);
    exportKanban.mockResolvedValue({ ok: true, path: '/x.json', specs: 1, tasks: 1, droppedDependencies: 3 });
    await mount().exportBoard();
    expect(toastShow).toHaveBeenCalledWith(expect.stringContaining('sdd.export_dropped'), { kind: 'info' });
  });

  it('does nothing when the selector is dismissed', async () => {
    dialogAnswers(undefined);
    await mount().exportBoard();
    expect(exportKanban).not.toHaveBeenCalled();
    expect(toastShow).not.toHaveBeenCalled();
  });

  it('stays silent when the user cancels the save dialog', async () => {
    dialogAnswers(['S-1', 'S-2']);
    exportKanban.mockResolvedValue({ ok: false, error: 'cancelled' });
    await mount().exportBoard();
    expect(toastShow).not.toHaveBeenCalled();
  });

  it('shows the translated error, never the raw code', async () => {
    importKanban.mockResolvedValue({ ok: false, error: 'unsupported_version' });
    await mount().importBoard();
    expect(toastShow).toHaveBeenCalledWith('sdd.transfer_error.unsupported_version', { kind: 'error', durationMs: 6000 });
  });

  it('falls back to a generic error for an unknown code', async () => {
    importKanban.mockResolvedValue({ ok: false, error: 'something_new' });
    await mount().importBoard();
    expect(toastShow).toHaveBeenCalledWith('sdd.transfer_error.unknown', { kind: 'error', durationMs: 6000 });
  });

  it('reports what an import created, updated and skipped', async () => {
    importKanban.mockResolvedValue({
      ok: true,
      summary: {
        specs: { created: 1, updated: 0, skipped: 0 },
        tasks: { created: 2, updated: 1, skipped: 3 },
        droppedDependencies: 0,
      },
    });
    await mount().importBoard();
    expect(importKanban).toHaveBeenCalledWith('tienda-qa');
    expect(toastShow).toHaveBeenCalledWith(expect.stringContaining('sdd.import_done'), { kind: 'success' });
  });
});

describe('KanbanModalComponent archived specs (S-105)', () => {
  const fullBoard = signal<KanbanBoardView | null>(null);
  const board = computed(() => {
    const full = fullBoard();
    return full && activeBoard(full);
  });
  const createTask = vi.fn();

  const spec = (id: string, archivedAt?: number) => ({
    id, uuid: `u-${id}`, title: id, description: '', createdAt: 1, updatedAt: 1,
    ...(archivedAt !== undefined && { archivedAt }),
  });
  const task = (id: string, specId: string) => ({
    id, specId, title: id, column: 'done' as const, dependsOn: [], sortIndex: 0,
    unreadCount: 0, subagentNames: [], hasCommit: false,
  });
  const view = (specs: ReturnType<typeof spec>[]): KanbanBoardView => ({
    projectPath: 'tienda-qa',
    specs,
    tasks: [task('T-1', 'S-1'), task('T-2', 'S-2')],
  });

  function mount() {
    const fixture = TestBed.createComponent(KanbanModalComponent);
    fixture.detectChanges();
    return fixture;
  }

  const values = (c: KanbanModalComponent) => c.specFilterOptions().map((o) => o.value);
  const doneIds = (c: KanbanModalComponent) => c.cardsIn('done').map((t) => t.id);

  function selectArchived() {
    const fixture = mount();
    const c = fixture.componentInstance;
    c.showArchived.set(true);
    c.specFilter.set('S-2');
    fixture.detectChanges();
    return { fixture, c };
  }

  beforeEach(() => {
    createTask.mockReset();
    fullBoard.set(view([spec('S-1'), spec('S-2', 5)]));
    TestBed.configureTestingModule({
      imports: [KanbanModalComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: { selectedProject: signal('tienda-qa'), isRunning: () => false } },
        { provide: ElectronApiService, useValue: { kanbanCreateTask: createTask } },
        { provide: KanbanStateService, useValue: { board, fullBoard, loadBoard: vi.fn(), isPlanning: () => false } },
        { provide: Dialog, useValue: { open: vi.fn() } },
        { provide: DialogService, useValue: {} },
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: DialogRef, useValue: { close: vi.fn() } },
      ],
    });
  });

  it('hides archived specs from the filter by default', () => {
    expect(values(mount().componentInstance)).toEqual(['', 'S-1']);
  });

  it('lists archived specs in warn tone when checked, without mixing their cards', () => {
    const fixture = mount();
    const c = fixture.componentInstance;
    c.showArchived.set(true);
    fixture.detectChanges();

    expect(values(c)).toEqual(['', 'S-1', 'S-2']);
    expect(c.specFilterOptions().map((o) => o.tone)).toEqual([undefined, undefined, 'warn']);
    expect(c.specFilterOptions()[0]!.label).toContain('(1)');
    expect(c.specFilterOptions()[2]!.label).toContain('sdd.archived_tag');
    expect(doneIds(c)).toEqual(['T-1']);
  });

  it('shows an archived spec\'s cards read-only', async () => {
    const { fixture, c } = selectArchived();

    expect(doneIds(c)).toEqual(['T-2']);
    expect(c.viewingArchived()).toBe(true);
    expect(c.finishedSpec()).toBeNull();
    await c.createQuick('todo', 'x');
    c.toggleCreate();
    expect(createTask).not.toHaveBeenCalled();
    expect(c.creating()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).querySelector('.dsk-quick-add-btn')).toBeNull();
    expect((fixture.nativeElement as HTMLElement).querySelector('ds-kanban-card.cdk-drag-disabled')).not.toBeNull();
  });

  it('closes an open create form when an archived spec is selected', () => {
    const fixture = mount();
    const c = fixture.componentInstance;
    c.toggleCreate();
    c.showArchived.set(true);
    c.specFilter.set('S-2');
    fixture.detectChanges();
    expect(c.creating()).toBe(false);
  });

  it('falls back to all specs when unchecked', () => {
    const { fixture, c } = selectArchived();

    c.showArchived.set(false);
    fixture.detectChanges();

    expect(c.specFilter()).toBe('');
    expect(doneIds(c)).toEqual(['T-1']);
  });

  it('keeps the filter reachable when every spec is archived', () => {
    fullBoard.set(view([spec('S-1', 4), spec('S-2', 5)]));
    const fixture = mount();
    const box = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.dsk-show-archived input');

    box!.click();
    fixture.detectChanges();

    expect(values(fixture.componentInstance)).toEqual(['', 'S-1', 'S-2']);
  });

  it('follows a spec reopened while selected', () => {
    const { fixture, c } = selectArchived();

    fullBoard.set(view([spec('S-1'), spec('S-2')]));
    fixture.detectChanges();

    expect(c.viewingArchived()).toBe(false);
    expect(doneIds(c)).toEqual(['T-2']);
  });

  it('does not leak cards when the selected spec is archived with the box unchecked', () => {
    fullBoard.set(view([spec('S-1'), spec('S-2')]));
    const fixture = mount();
    const c = fixture.componentInstance;
    c.specFilter.set('S-2');
    fixture.detectChanges();

    fullBoard.set(view([spec('S-1'), spec('S-2', 9)]));
    fixture.detectChanges();

    expect(doneIds(c)).toEqual(['T-1']);
  });
});
