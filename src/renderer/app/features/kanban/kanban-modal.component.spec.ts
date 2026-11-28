/**
 * Kanban board shell: Esc closes it (T-635) and the empty state does not promise
 * a control it does not have nor leave a blank band under the header (T-635/T-694).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { signal } from '@angular/core';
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
        { provide: KanbanStateService, useValue: { board, loadBoard: vi.fn(), isPlanning: () => false } },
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
});
