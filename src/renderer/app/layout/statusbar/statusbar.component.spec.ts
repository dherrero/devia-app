import { describe, it, expect, beforeEach, vi } from 'vitest';
import { computed, signal, type Signal, type WritableSignal } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DialogService } from '@devia/ui';
import { StatusbarComponent } from './statusbar.component';
import { AgentPickerComponent } from './agent-picker/agent-picker.component';
import { AppStateService } from '../../core/services/app-state.service';
import { KeyboardShortcutsService } from '../../core/layout/keyboard-shortcuts.service';
import { ElectronApiService } from '../../core/services/electron-api.service';
import type { BillingMode } from '../../../../shared/domain/billing';
import type { GitInfo } from '../../../types/devia';

type StatusbarStub = {
  selectedProject: WritableSignal<string | null>;
  focusedKey: WritableSignal<string | null>;
  gitInfo: WritableSignal<GitInfo | null>;
  syncingGit: WritableSignal<boolean>;
  activeModel: WritableSignal<string | null>;
  config: WritableSignal<{ agentId: string; agentModels?: Record<string, { model?: string; reasoning?: string }> } | null>;
  detectedAgents: WritableSignal<{ id: string; name: string; reasoningOptions?: { id: string; label: string }[] }[] | null>;
  /** S-53: the focused pane's effective agent; follows config.agentId unless overridden. */
  effectiveAgentId: Signal<string>;
  effectiveOverride: WritableSignal<string | null>;
  contextPct: WritableSignal<number | null>;
  contextUsageTokens: WritableSignal<number | null>;
  contextWindowTokens: WritableSignal<number | null>;
  sessionCostUsd: WritableSignal<number | null>;
  sessionCostTurns: WritableSignal<readonly { turn: number; costUsd: number }[]>;
  currentBillingMode: WritableSignal<BillingMode>;
  runMode: WritableSignal<'plan' | 'apply' | 'apply-yolo'>;
  isRunning: (p: string) => boolean;
  syncGit: () => Promise<void>;
};

function makeStub(): StatusbarStub {
  const config = signal<{ agentId: string; agentModels?: Record<string, { model?: string; reasoning?: string }> } | null>(null);
  const effectiveOverride = signal<string | null>(null);
  return {
    effectiveOverride,
    effectiveAgentId: computed(() => effectiveOverride() ?? config()?.agentId ?? ''),
    selectedProject: signal<string | null>('/tmp/p'),
    focusedKey: signal<string | null>('/tmp/p'),
    gitInfo: signal<GitInfo | null>(null),
    syncingGit: signal<boolean>(false),
    activeModel: signal<string | null>(null),
    config,
    detectedAgents: signal<{ id: string; name: string; reasoningOptions?: { id: string; label: string }[] }[] | null>(null),
    contextPct: signal<number | null>(null),
    contextUsageTokens: signal<number | null>(null),
    contextWindowTokens: signal<number | null>(null),
    sessionCostUsd: signal<number | null>(null),
    sessionCostTurns: signal<readonly { turn: number; costUsd: number }[]>([]),
    currentBillingMode: signal<BillingMode>('unknown'),
    runMode: signal<'plan' | 'apply' | 'apply-yolo'>('apply'),
    isRunning: () => false,
    syncGit: () => Promise.resolve(),
  };
}

describe('StatusbarComponent — centered group (S-1 T-3)', () => {
  let fixture: ComponentFixture<StatusbarComponent>;
  let stub: StatusbarStub;
  const shortcuts = { openSettings: vi.fn() };
  const dialogs = { open: vi.fn() };
  const api = { keepAwakeGet: () => Promise.resolve({ enabled: false, scheduledRoutines: false, telegram: false }), onKeepAwakeChanged: vi.fn(), getAppVersion: () => Promise.resolve('9.9.9'), setAgentModel: vi.fn(), getConfig: vi.fn() };

  beforeEach(async () => {
    stub = makeStub();
    shortcuts.openSettings.mockClear();
    dialogs.open.mockReset();
    api.setAgentModel.mockReset().mockResolvedValue({});
    api.getConfig.mockReset();
    await TestBed.configureTestingModule({
      imports: [StatusbarComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: stub },
        { provide: KeyboardShortcutsService, useValue: shortcuts },
        { provide: ElectronApiService, useValue: api },
        { provide: DialogService, useValue: dialogs },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(StatusbarComponent);
  });

  // ── mode chip (T-665) ───────────────────────────────────────────────────

  it('T-665: the mode chip is ONE full phrase per mode, in the language order (no "<mode> modo")', async () => {
    const { TranslateService } = await import('@ngx-translate/core');
    const t = TestBed.inject(TranslateService);
    t.setTranslation('es', { statusbar: { mode_plan: 'Modo Plan', mode_apply: 'Modo Apply', mode_yolo: 'Modo YOLO' } });
    t.use('es');
    const text = (): string => fixture.nativeElement.querySelector('.mode-text').textContent.replace(/\s+/g, ' ').trim();
    stub.runMode.set('plan');
    fixture.detectChanges();
    expect(text()).toBe('Modo Plan');
    stub.runMode.set('apply-yolo');
    fixture.detectChanges();
    expect(text()).toBe('Modo YOLO');
  });

  // ── shortModel ──────────────────────────────────────────────────────────

  it('shortModel() strips the "claude-" prefix', () => {
    expect(fixture.componentInstance.shortModel('claude-opus-4-7')).toBe('opus-4-7');
  });

  it('shortModel() strips the "anthropic." prefix', () => {
    expect(fixture.componentInstance.shortModel('anthropic.claude-3')).toBe('claude-3');
  });

  it('shortModel() returns unprefixed model names unchanged', () => {
    expect(fixture.componentInstance.shortModel('gpt-5-mini')).toBe('gpt-5-mini');
    expect(fixture.componentInstance.shortModel('gemini-2.5-pro')).toBe('gemini-2.5-pro');
  });

  // ── center group visibility ─────────────────────────────────────────────

  it('does not render the center group when activeModel is null', () => {
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.center-group')).toBeNull();
  });

  it('renders the model label (shortened) when activeModel is set', () => {
    stub.activeModel.set('claude-opus-4-7');
    fixture.detectChanges();
    const label = fixture.nativeElement.querySelector('.model-label');
    expect(label).not.toBeNull();
    expect(label.textContent.trim()).toBe('opus-4-7');
  });

  // ── agent chip ──────────────────────────────────────────────────────────

  it('renders the agent display name before the model', () => {
    stub.config.set({ agentId: 'claude' });
    stub.detectedAgents.set([{ id: 'claude', name: 'Claude Code' }]);
    stub.activeModel.set('claude-opus-4-7');
    fixture.detectChanges();
    const group = fixture.nativeElement.querySelector('.center-group') as HTMLElement;
    expect(group.firstElementChild?.classList.contains('agent-chip')).toBe(true);
    expect(group.querySelector('.agent-label')?.textContent?.trim()).toBe('Claude Code');
  });

  it('falls back to the agent id and shows the chip without an active model', () => {
    stub.config.set({ agentId: 'codex' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.agent-label')?.textContent?.trim()).toBe('codex');
    expect(fixture.nativeElement.querySelector('.model')).toBeNull();
  });

  it('opens the project agent picker when the chip is clicked (S-53)', () => {
    stub.config.set({ agentId: 'claude' });
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.agent-chip') as HTMLButtonElement).click();
    expect(dialogs.open).toHaveBeenCalledWith(AgentPickerComponent);
    expect(shortcuts.openSettings).not.toHaveBeenCalled();
  });

  it('falls back to Settings when there is no project to assign an agent to', () => {
    stub.config.set({ agentId: 'claude' });
    stub.selectedProject.set(null);
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.agent-chip') as HTMLButtonElement).click();
    expect(shortcuts.openSettings).toHaveBeenCalledWith('execution');
    expect(dialogs.open).not.toHaveBeenCalled();
  });

  it('disables the chip while an instruction runs, so the agent cannot change mid-run', () => {
    stub.config.set({ agentId: 'claude' });
    stub.isRunning = () => true;
    fixture.detectChanges();
    const chip = fixture.nativeElement.querySelector('.agent-chip') as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
    chip.click();
    expect(dialogs.open).not.toHaveBeenCalled();
  });

  // ── effort selector ─────────────────────────────────────────────────────

  const LEVELS = [{ id: 'default', label: 'Default' }, { id: 'high', label: 'High' }];

  it('hides the effort selector when the agent exposes no reasoning options', () => {
    stub.config.set({ agentId: 'gemini' });
    stub.detectedAgents.set([{ id: 'gemini', name: 'Gemini' }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.effort-select')).toBeNull();
  });

  it('shows the effort selector between model and context bar', () => {
    stub.config.set({ agentId: 'claude' });
    stub.detectedAgents.set([{ id: 'claude', name: 'Claude Code', reasoningOptions: LEVELS }]);
    stub.activeModel.set('claude-opus-4-7');
    stub.contextPct.set(0.3);
    fixture.detectChanges();
    const kids = Array.from(fixture.nativeElement.querySelector('.center-group').children) as HTMLElement[];
    const names = kids.map((k) => k.classList.contains('agent-chip') ? 'agent' : k.classList.contains('model') ? 'model' : k.classList.contains('effort-select') ? 'effort' : k.classList.contains('ctx') ? 'ctx' : 'other');
    expect(names).toEqual(['agent', 'model', 'effort', 'ctx']);
  });

  it('persists a new effort preserving the current model, then refreshes config', async () => {
    stub.config.set({ agentId: 'claude', agentModels: { claude: { model: 'opus' } } });
    stub.detectedAgents.set([{ id: 'claude', name: 'Claude Code', reasoningOptions: LEVELS }]);
    api.getConfig.mockResolvedValue({ agentId: 'claude', agentModels: { claude: { model: 'opus', reasoning: 'high' } } });
    await fixture.componentInstance.onReasoningChange('high');
    expect(api.setAgentModel).toHaveBeenCalledWith({ agentId: 'claude', model: 'opus', reasoning: 'high' });
    expect(fixture.componentInstance.activeReasoning()).toBe('high');
  });

  it('sends reasoning null when going back to default', async () => {
    stub.config.set({ agentId: 'claude', agentModels: { claude: { reasoning: 'high' } } });
    api.getConfig.mockResolvedValue({ agentId: 'claude' });
    await fixture.componentInstance.onReasoningChange('default');
    expect(api.setAgentModel).toHaveBeenCalledWith({ agentId: 'claude', model: null, reasoning: null });
  });

  // ── progress bar ────────────────────────────────────────────────────────

  it('does not render the progress bar when contextPct is null', () => {
    stub.activeModel.set('claude-opus-4-7');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.ctx')).toBeNull();
  });

  it('renders the progress bar fill with width matching contextPct', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.contextPct.set(0.25);
    fixture.detectChanges();
    const fill = fixture.nativeElement.querySelector('.ctx .bar .fill') as HTMLElement;
    expect(fill).not.toBeNull();
    expect(fill.style.width).toBe('25%');
  });

  it('adds .warn to bar and pct when contextPct >= 0.8', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.contextPct.set(0.85);
    fixture.detectChanges();
    const bar = fixture.nativeElement.querySelector('.ctx .bar');
    const pct = fixture.nativeElement.querySelector('.ctx .pct');
    expect(bar.classList.contains('warn')).toBe(true);
    expect(pct.classList.contains('warn')).toBe(true);
  });

  it('does NOT add .warn when contextPct is below 0.8', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.contextPct.set(0.5);
    fixture.detectChanges();
    const bar = fixture.nativeElement.querySelector('.ctx .bar');
    const pct = fixture.nativeElement.querySelector('.ctx .pct');
    expect(bar.classList.contains('warn')).toBe(false);
    expect(pct.classList.contains('warn')).toBe(false);
  });

  it('renders the percentage label rounded to whole numbers', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.contextPct.set(0.473);
    fixture.detectChanges();
    const pct = fixture.nativeElement.querySelector('.ctx .pct');
    expect(pct.textContent.trim()).toBe('47%');
  });

  // ── cost visibility ─────────────────────────────────────────────────────

  it('shows the cost when billingMode is "subscription" (cost is informational, not billing)', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.currentBillingMode.set('subscription');
    stub.sessionCostUsd.set(0.42);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.cost')).not.toBeNull();
  });

  it('shows the cost when billingMode is "unknown" but the CLI reported a cost', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.currentBillingMode.set('unknown');
    stub.sessionCostUsd.set(0.42);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.cost')).not.toBeNull();
  });

  it('hides the cost when sessionCostUsd is null', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.currentBillingMode.set('api');
    stub.sessionCostUsd.set(null);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.cost')).toBeNull();
  });

  it('hides the cost when sessionCostUsd is 0', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.currentBillingMode.set('api');
    stub.sessionCostUsd.set(0);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.cost')).toBeNull();
  });

  it('shows the cost formatted as $X.YY when sessionCostUsd > 0', () => {
    stub.activeModel.set('claude-opus-4-7');
    stub.currentBillingMode.set('api');
    stub.sessionCostUsd.set(0.4237);
    fixture.detectChanges();
    const cost = fixture.nativeElement.querySelector('.cost');
    expect(cost).not.toBeNull();
    expect(cost.textContent.trim()).toBe('$0.42');
  });

  // ── cost tooltip breakdown (S-1 T-4) ──────────────────────────────────────

  it('costTooltip() returns just the header when there are no per-turn costs', () => {
    stub.sessionCostTurns.set([]);
    // No translations registered in the test module, so instant() echoes keys.
    expect(fixture.componentInstance.costTooltip()).toBe('statusbar.cost_tooltip');
  });

  it('costTooltip() lists one line per turn under the header', () => {
    stub.sessionCostTurns.set([
      { turn: 1, costUsd: 0.01 },
      { turn: 2, costUsd: 0.02 },
      { turn: 3, costUsd: 0.03 },
    ]);
    const lines = fixture.componentInstance.costTooltip().split('\n');
    expect(lines.length).toBe(4); // header + 3 turns
    expect(lines[0]).toBe('statusbar.cost_tooltip');
  });

  it('costTooltip() caps the breakdown at the last 8 turns', () => {
    const turns = Array.from({ length: 12 }, (_, i) => ({ turn: i + 1, costUsd: 0.01 }));
    stub.sessionCostTurns.set(turns);
    const lines = fixture.componentInstance.costTooltip().split('\n');
    expect(lines.length).toBe(9); // header + last 8 turns
  });
});
