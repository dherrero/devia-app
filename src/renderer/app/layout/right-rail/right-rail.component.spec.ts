import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { IconComponent, TooltipDirective } from '@devia/ui';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentInstructionsHealthService } from '../../core/services/agent-instructions-health.service';
import { AppStateService } from '../../core/services/app-state.service';
import { ProjectAssetsService } from '../../core/services/project-assets.service';
import { ToastService } from '../../core/services/toast.service';
import { KanbanStateService } from '../../features/kanban/services/kanban-state.service';
import { RightRailComponent } from './right-rail.component';
import { RightRailStateService } from './services/right-rail-state.service';

describe('RightRailComponent — code graph button (S-44 T-506)', () => {
  let fixture: ComponentFixture<RightRailComponent>;
  const navigateByUrl = vi.fn(() => Promise.resolve(true));
  const warning = signal<unknown>(null);

  beforeEach(async () => {
    navigateByUrl.mockClear();
    warning.set(null);
    await TestBed.configureTestingModule({
      imports: [RightRailComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: AppStateService,
          useValue: {
            selectedProject: signal<string | null>('proj-a'),
            splitActive: signal(false),
            dockerAvailable: signal(false),
            workdir: signal<string | null>('proj-a'),
            isRunning: () => false,
          },
        },
        {
          provide: RightRailStateService,
          useValue: {
            activeTab: signal(null),
            widthPx: signal(320),
            isOpen: signal(false),
            isResizing: signal(false),
            setWidth: vi.fn(),
            openTab: vi.fn(),
            toggleTab: vi.fn(),
          },
        },
        {
          provide: ProjectAssetsService,
          useValue: { skillCount: signal(0), mcpCount: signal(0), subAgentCount: signal(0) },
        },
        { provide: KanbanStateService, useValue: { board: signal(null), isPlanning: () => false } },
        { provide: AgentInstructionsHealthService, useValue: { warning } },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: Dialog, useValue: { open: vi.fn() } },
        { provide: Router, useValue: { navigateByUrl } },
      ],
    })
      .overrideComponent(RightRailComponent, {
        set: { imports: [TooltipDirective, IconComponent, TranslateModule], schemas: [NO_ERRORS_SCHEMA] },
      })
      .compileComponents();
    fixture = TestBed.createComponent(RightRailComponent);
    fixture.detectChanges();
  });

  const buttons = (): HTMLButtonElement[] =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.dsr-rail-btn'));
  const graphButton = (): HTMLButtonElement | undefined =>
    buttons().find((b) => b.getAttribute('aria-label') === 'codeGraph.title');

  it('renders the code graph button right after the Kanban button', () => {
    const labels = buttons().map((b) => b.getAttribute('aria-label'));
    expect(labels.indexOf('codeGraph.title')).toBe(labels.indexOf('sdd.kanban_title') + 1);
  });

  it('shows the graph warning badge only when there is a warning (S-116)', () => {
    const badge = (): Element | null => (fixture.nativeElement as HTMLElement).querySelector('[data-testid="graph-warning-badge"]');
    expect(badge()).toBeNull();
    warning.set({ file: 'AGENTS.md', chars: 50_000, approxTokens: 12_500 });
    fixture.detectChanges();
    expect(badge()).not.toBeNull();
    const button = badge()?.closest('button');
    expect(button?.getAttribute('aria-label')).toContain('codeGraph.memory_warning.badge');
  });

  it('navigates to /graph when clicked', () => {
    graphButton()?.click();
    expect(navigateByUrl).toHaveBeenCalledWith('/graph');
  });

  it('renders a routines button that navigates to /routines (S-86)', () => {
    const button = buttons().find((b) => b.getAttribute('aria-label') === 'routines.title');
    expect(button).toBeDefined();
    button?.click();
    expect(navigateByUrl).toHaveBeenCalledWith('/routines');
  });

  it('hosts the active-routines badge inside the routines button', () => {
    const button = buttons().find((b) => b.getAttribute('aria-label') === 'routines.title');
    expect(button?.querySelector('ds-routines-badge')).not.toBeNull();
  });

  it('keeps the Kanban button navigating to /kanban', () => {
    buttons().find((b) => b.getAttribute('aria-label') === 'sdd.kanban_title')?.click();
    expect(navigateByUrl).toHaveBeenCalledWith('/kanban');
  });
});

describe('RightRailComponent — shortcut hints (T-633)', () => {
  async function shortcutsFor(platform: string): Promise<{ tree: string; terminal: string }> {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [RightRailComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: { selectedProject: signal<string | null>('p'), splitActive: signal(false), dockerAvailable: signal(false), workdir: signal<string | null>('p'), isRunning: () => false } },
        { provide: RightRailStateService, useValue: { activeTab: signal(null), widthPx: signal(320), isOpen: signal(false), isResizing: signal(false), setWidth: vi.fn(), openTab: vi.fn(), toggleTab: vi.fn() } },
        { provide: ProjectAssetsService, useValue: { skillCount: signal(0), mcpCount: signal(0), subAgentCount: signal(0) } },
        { provide: KanbanStateService, useValue: { board: signal(null), isPlanning: () => false } },
        { provide: AgentInstructionsHealthService, useValue: { warning: signal(null) } },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: Dialog, useValue: { open: vi.fn() } },
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
      ],
    })
      .overrideComponent(RightRailComponent, { set: { imports: [TooltipDirective, IconComponent, TranslateModule], schemas: [NO_ERRORS_SCHEMA] } })
      .compileComponents();
    const c = TestBed.createComponent(RightRailComponent).componentInstance;
    return { tree: c.treeShortcut, terminal: c.terminalShortcut };
  }

  it('shows the real command symbol on macOS, never a "?" placeholder', async () => {
    const s = await shortcutsFor('MacIntel');
    expect(s.tree).toBe('\u2318+Shift+E');
    expect(s.terminal).toBe('\u2318+J');
    expect(s.tree + s.terminal).not.toContain('?');
  });

  it('shows Ctrl elsewhere', async () => {
    const s = await shortcutsFor('Linux x86_64');
    expect(s.tree).toBe('Ctrl+Shift+E');
    expect(s.terminal).toBe('Ctrl+J');
  });
});
