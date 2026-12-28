import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { DialogService } from '@devia/ui';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AgentInstructionsHealth } from '../../../../../../shared/domain/agent-instructions';
import { AgentInstructionsHealthService } from '../../../../core/services/agent-instructions-health.service';
import { AppStateService } from '../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../core/services/electron-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { CodeGraphMemoryWarningComponent } from './memory-warning.component';

describe('CodeGraphMemoryWarningComponent (S-116)', () => {
  let fixture: ComponentFixture<CodeGraphMemoryWarningComponent>;
  const warning = signal<AgentInstructionsHealth | null>(null);
  const project = signal<string | null>('proj-a');
  const running = signal(false);
  const calls: string[] = [];
  const confirm = vi.fn(() => of(true));
  const show = vi.fn();
  const api = {
    resetSession: vi.fn(async () => void calls.push('reset')),
    sendInstruction: vi.fn(async (..._args: unknown[]) => {
      calls.push('send');
      return { queued: false };
    }),
  };
  const appState = {
    selectedProject: project,
    isRunning: () => running(),
    resetSessionLocal: vi.fn(async () => void calls.push('resetLocal')),
    setRunMode: vi.fn(() => void calls.push('mode')),
    addMessage: vi.fn(() => void calls.push('bubble')),
  };
  const navigateByUrl = vi.fn(async () => true);

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const button = (): HTMLButtonElement | null => el().querySelector('[data-testid="cg-optimize"] button');
  const component = (): CodeGraphMemoryWarningComponent => fixture.componentInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    calls.length = 0;
    warning.set({ file: 'AGENTS.md', chars: 50_000, approxTokens: 12_500 });
    project.set('proj-a');
    running.set(false);
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [CodeGraphMemoryWarningComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AgentInstructionsHealthService, useValue: { warning } },
        { provide: AppStateService, useValue: appState },
        { provide: ElectronApiService, useValue: api },
        { provide: DialogService, useValue: { confirm } },
        { provide: ToastService, useValue: { show } },
        { provide: Router, useValue: { navigateByUrl } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(CodeGraphMemoryWarningComponent);
    fixture.detectChanges();
  });

  it('renders nothing without a warning', () => {
    warning.set(null);
    fixture.detectChanges();
    expect(el().querySelector('[data-testid="cg-memory-warning"]')).toBeNull();
  });

  it('shows the warning with its cost notice', () => {
    const text = el().querySelector('[data-testid="cg-memory-warning"]')?.textContent;
    expect(text).toContain('codeGraph.memory_warning.detail');
    expect(text).toContain('codeGraph.memory_warning.cost');
  });

  it('disables the button while the agent runs', () => {
    running.set(true);
    fixture.detectChanges();
    expect(button()?.disabled).toBe(true);
  });

  it('does nothing when the dialog is cancelled', async () => {
    confirm.mockReturnValueOnce(of(false));
    await component().optimize();
    expect(calls).toEqual([]);
  });

  it('does nothing when the project changed while confirming', async () => {
    confirm.mockImplementationOnce(() => {
      project.set('proj-b');
      return of(true);
    });
    await component().optimize();
    expect(calls).toEqual([]);
  });

  it('resets the session then sends the prompt in apply mode', async () => {
    await component().optimize();
    expect(calls).toEqual(['reset', 'resetLocal', 'mode', 'send', 'bubble']);
    expect(navigateByUrl).toHaveBeenCalledWith('/');
    expect(api.sendInstruction).toHaveBeenCalledWith(
      'proj-a', expect.stringContaining('`AGENTS.md`'), [], 'apply', 'codeGraph.memory_warning.request');
  });

  it('sends once on double click', async () => {
    await Promise.all([component().optimize(), component().optimize()]);
    expect(api.sendInstruction).toHaveBeenCalledTimes(1);
  });

  it('shows a toast when sending fails', async () => {
    api.sendInstruction.mockRejectedValueOnce(new Error('nope'));
    await component().optimize();
    expect(show).toHaveBeenCalledWith('codeGraph.memory_warning.failed', { kind: 'error' });
  });
});
