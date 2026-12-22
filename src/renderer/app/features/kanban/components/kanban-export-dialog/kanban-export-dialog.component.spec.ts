import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DIALOG_DATA, DialogRef } from '@devia/ui';

import { KanbanExportDialogComponent } from './kanban-export-dialog.component';

describe('KanbanExportDialogComponent (S-97)', () => {
  const close = vi.fn();
  const specs = [
    { id: 'S-1', title: 'Uno' },
    { id: 'S-2', title: 'Dos' },
    { id: 'S-3', title: 'Tres' },
  ];

  function mount() {
    const fixture = TestBed.createComponent(KanbanExportDialogComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  beforeEach(() => {
    close.mockClear();
    TestBed.configureTestingModule({
      imports: [KanbanExportDialogComponent, TranslateModule.forRoot()],
      providers: [
        { provide: DIALOG_DATA, useValue: { specs } },
        { provide: DialogRef, useValue: { close } },
      ],
    });
  });

  it('starts with every spec selected and confirms them in board order', () => {
    const c = mount();
    expect(c.selectedCount()).toBe(3);
    c.confirm();
    expect(close).toHaveBeenCalledWith(['S-1', 'S-2', 'S-3']);
  });

  it('toggling a spec off removes it from the result', () => {
    const c = mount();
    c.toggle('S-2');
    expect(c.isSelected('S-2')).toBe(false);
    c.confirm();
    expect(close).toHaveBeenCalledWith(['S-1', 'S-3']);
  });

  it('with nothing selected it cannot confirm', () => {
    const c = mount();
    c.toggleAll();
    expect(c.selectedCount()).toBe(0);
    expect(c.canConfirm()).toBe(false);
    c.confirm();
    expect(close).not.toHaveBeenCalled();
  });

  it('toggleAll selects everything again when some are off', () => {
    const c = mount();
    c.toggle('S-1');
    c.toggleAll();
    expect(c.selectedCount()).toBe(3);
  });

  it('cancel closes without a result', () => {
    const c = mount();
    c.cancel();
    expect(close).toHaveBeenCalledWith();
  });
});
