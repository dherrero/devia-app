import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, DialogService, IconComponent, SelectComponent, TooltipDirective } from '@devia/ui';
import {
  LucideArrowDownToLine,
  LucideBot,
  LucideCpu,
  LucideFolder,
  LucideGitBranch,
  LucideRefreshCw,
} from '@lucide/angular';
import { AppStateService } from '../../core/services/app-state.service';
import { ElectronApiService } from '../../core/services/electron-api.service';
import { KeyboardShortcutsService } from '../../core/layout/keyboard-shortcuts.service';
import { KeepAwakeToggleComponent } from './keep-awake-toggle/keep-awake-toggle.component';
import { AgentPickerComponent } from './agent-picker/agent-picker.component';
import { BranchSwitcherComponent } from '../../features/git/branch-switcher/branch-switcher.component';

@Component({
  selector: 'ds-statusbar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [KeepAwakeToggleComponent, ButtonComponent, DecimalPipe, FormsModule, IconComponent, SelectComponent, TranslateModule, TooltipDirective],
  templateUrl: './statusbar.component.html',
  styleUrl: './statusbar.component.scss',
})
export class StatusbarComponent {
  readonly state = inject(AppStateService);
  private readonly translate = inject(TranslateService);
  private readonly dialogs = inject(DialogService);
  private readonly api = inject(ElectronApiService);
  private readonly shortcuts = inject(KeyboardShortcutsService);
  readonly LucideArrowDownToLine = LucideArrowDownToLine;
  readonly LucideBot = LucideBot;
  readonly LucideCpu = LucideCpu;
  readonly LucideFolder = LucideFolder;
  readonly LucideGitBranch = LucideGitBranch;
  readonly LucideRefreshCw = LucideRefreshCw;

  // Real running app version (synced to the release tag at build time), so the
  // footer matches the downloads page instead of a stale hardcoded string.
  readonly version = signal('');

  constructor() {
    void this.api.getAppVersion().then((v) => this.version.set(v ? `v${v}` : ''));
  }

  // Statusbar reflects the FOCUSED session's mode (T-148/T-155): the focused
  // split pane's key, or the selected project for the primary/single pane.
  readonly mode = computed(() => this.state.runMode(this.state.focusedKey() ?? ''));

  readonly modeLabel = computed(() => {
    switch (this.mode()) {
      case 'plan':       return 'statusbar.mode_plan';
      case 'apply':      return 'statusbar.mode_apply';
      case 'apply-yolo': return 'statusbar.mode_yolo';
    }
  });

  readonly leafName = computed(() => {
    const p = this.state.selectedProject();
    return p ? p.split('/').pop() ?? p : '';
  });

  readonly currentRunning = computed(() => {
    const p = this.state.focusedKey();
    return p ? this.state.isRunning(p) : false;
  });

  readonly canSync = computed(() => {
    const g = this.state.gitInfo();
    return !!g && !!g.defaultBranch && g.branch !== g.defaultBranch && !g.dirty;
  });

  // The footer branch indicator is clickable only when we can safely switch the
  // BASE checkout: a project + git repo, not in split view, no agent running.
  // The authoritative guards live in AppStateService.checkoutBranch.
  readonly canSwitchBranch = computed(() => {
    const p = this.state.selectedProject();
    return !!p && !!this.state.gitInfo() && !this.state.splitActive() && !this.state.isRunning(p);
  });

  openBranchSwitcher() {
    if (!this.canSwitchBranch()) return;
    this.dialogs.open(BranchSwitcherComponent);
  }

  // The "behind N" chip becomes a one-click `git pull --ff-only` when we're
  // behind the upstream on the base checkout, not in split view, no agent
  // running. Authoritative guard lives in AppStateService.pullGit.
  readonly canPull = computed(() => {
    const p = this.state.selectedProject();
    const g = this.state.gitInfo();
    return !!p && !!g && g.behind > 0 && !this.state.splitActive() && !this.state.isRunning(p);
  });

  onPull() {
    if (!this.canPull()) return;
    void this.state.pullGit();
  }

  // Active agent's display name (falls back to its id until detection lands).
  readonly agentName = computed<string>(() => {
    const id = this.state.effectiveAgentId();
    if (!id) return '';
    return this.state.detectedAgents()?.find((a) => a.id === id)?.name ?? id;
  });

  // Effort levels the active agent exposes (empty → no selector in the footer).
  readonly reasoningOptions = computed(() => {
    const id = this.state.effectiveAgentId();
    const agent = this.state.detectedAgents()?.find((a) => a.id === id);
    return (agent?.reasoningOptions ?? []).map((r) => ({ value: r.id, label: r.label }));
  });

  readonly activeReasoning = computed<string>(() => {
    const cfg = this.state.config();
    return (cfg && cfg.agentModels?.[this.state.effectiveAgentId()]?.reasoning) || 'default';
  });

  async onReasoningChange(reasoning: string): Promise<void> {
    const cfg = this.state.config();
    if (!cfg || reasoning === this.activeReasoning()) return;
    // agent:setModel overwrites BOTH fields, so forward the current model.
    const agentId = this.state.effectiveAgentId();
    const model = cfg.agentModels?.[agentId]?.model ?? null;
    await this.api.setAgentModel({
      agentId,
      model,
      reasoning: reasoning === 'default' ? null : reasoning,
    });
    this.state.config.set(await this.api.getConfig());
  }

  /** S-53: with a project, the chip picks THAT project's agent; without one, Settings chooses the default. */
  readonly canPickAgent = computed(() => !!this.state.selectedProject());
  /** The agent cannot change under a run that is already working. */
  readonly agentPickerLocked = computed(() => {
    const key = this.state.focusedKey();
    return !!key && this.state.isRunning(key);
  });

  openAgentSettings() {
    if (this.agentPickerLocked()) return;
    if (this.canPickAgent()) {
      this.dialogs.open(AgentPickerComponent);
      return;
    }
    this.shortcuts.openSettings('execution');
  }

  readonly showCost = computed<boolean>(() => (this.state.sessionCostUsd() ?? 0) > 0);

  readonly contextTooltip = computed<string>(() => {
    const used = this.state.contextUsageTokens();
    const total = this.state.contextWindowTokens();
    if (used === null || total === null) return '';
    const base = this.translate.instant('statusbar.context_tooltip', {
      used: used.toLocaleString(),
      total: total.toLocaleString(),
    });
    const compactions = this.state.compactionCount();
    if (compactions > 0) {
      return `${base} · ${this.translate.instant('statusbar.context_compactions', { count: compactions })}`;
    }
    return base;
  });

  private readonly MAX_COST_TURNS = 8;

  readonly costTooltip = computed<string>(() => {
    const turns = this.state.sessionCostTurns();
    const header = this.translate.instant('statusbar.cost_tooltip');
    if (turns.length === 0) return header;
    const recent = turns.slice(-this.MAX_COST_TURNS);
    const lines = recent.map((t) =>
      this.translate.instant('statusbar.cost_turn', {
        turn: t.turn,
        cost: t.costUsd.toFixed(2),
      }),
    );
    return [header, ...lines].join('\n');
  });

  shortModel(model: string): string {
    const local = /^(?:local|devia-local)\/(.+)$/.exec(model);
    if (local) return `${local[1]} (local)`;
    if (model.startsWith('claude-')) return model.slice('claude-'.length);
    if (model.startsWith('anthropic.')) return model.slice('anthropic.'.length);
    return model;
  }

  onSync() { void this.state.syncGit(); }
}
