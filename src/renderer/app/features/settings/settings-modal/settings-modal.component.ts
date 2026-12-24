import { DEFAULT_AGENT_ID } from '../../../../../shared/domain/agent';
import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { SessionImportModalComponent } from '../../session-import/session-import-modal.component';
import type { MenuActionItemDef } from '@devia/ui';
import { AlertComponent, ButtonComponent, DIALOG_DATA, DialogRef, IconComponent, MenuItemComponent, SelectComponent } from '@devia/ui';
import { FormsModule } from '@angular/forms';
import { LucideCpu, LucideFolder, LucideSparkles, LucideLayoutPanelLeft, LucidePalette, LucideRadio, LucideRocket, LucideSettings, LucideX } from '@lucide/angular';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import type { MemoryConfig, RemoteControlConfig } from '../../../../../shared/domain/config';
import type { RemoteControlStatus } from '../../../../../shared/domain/remote-control';
import type { AuditEntry, DetectedAgentView } from '../../../../types/devia';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import {
  applyStyle,
  applyTheme,
  resolveStyle,
  resolveTheme,
  type Theme,
} from '../../../core/theme/accent-palettes';
import { ToastService } from '../../../core/services/toast.service';
import { AgentSwitchHandoffService } from '../../../core/services/agent-switch-handoff.service';
import type { ModalNavSection } from '../../../shared/components/modal-shell/modal-shell.component';
import type { AgentForm, RemoteForm, WorkspaceForm } from './models/settings-forms.model';
import { SettingsAppearanceSectionComponent } from './components/settings-appearance-section/settings-appearance-section.component';
import { SettingsExecutionSectionComponent } from './components/settings-execution-section/settings-execution-section.component';
import { SettingsMemorySectionComponent } from './components/settings-memory-section/settings-memory-section.component';
import { SettingsVerificationSectionComponent } from './components/settings-verification-section/settings-verification-section.component';
import { SettingsStarterKitSectionComponent } from './components/settings-starter-kit-section/settings-starter-kit-section.component';
import { SettingsUiToolsSectionComponent } from './components/settings-ui-tools-section/settings-ui-tools-section.component';
import type { UiToolName } from '../../../../../shared/domain/ui-tools';
import { SettingsRemoteSectionComponent } from './components/settings-remote-section/settings-remote-section.component';
import { SettingsWorkspaceSectionComponent } from './components/settings-workspace-section/settings-workspace-section.component';
import { DEFAULT_CROSS_AGENT_CONFIG, normalizeCrossAgentConfig, type CrossAgentConfig } from '../../../../../shared/domain/cross-agent-config';
import { normalizeGuardSettings, type GuardSettings } from '../../../../../shared/domain/guards';
import { DEFAULT_SESSION_RETENTION, normalizeSessionRetention, type SessionRetentionSettings } from '../../../../../shared/domain/session-retention';
import { DEFAULT_CHECKPOINT_SETTINGS, normalizeCheckpointSettings, type CheckpointSettings } from '../../../../../shared/domain/checkpoint';

function isDarkTheme(theme: Theme): boolean {
  return theme === 'dark' || theme === 'navy-dark';
}

function isNavyTheme(theme: Theme): boolean {
  return theme === 'navy' || theme === 'navy-dark';
}

function settingsThemeKey(dark: boolean, sharp: boolean): Theme {
  if (sharp) return dark ? 'navy-dark' : 'navy';
  return dark ? 'dark' : 'light';
}

@Component({
  selector: 'ds-settings-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AlertComponent,
    ButtonComponent,
    FormsModule,
    IconComponent,
    MenuItemComponent,
    SelectComponent,
    TranslateModule,
    SettingsAppearanceSectionComponent,
    SettingsExecutionSectionComponent,
    SettingsMemorySectionComponent,
    SettingsStarterKitSectionComponent,
    SettingsVerificationSectionComponent,
    SettingsUiToolsSectionComponent,
    SettingsRemoteSectionComponent,
    SettingsWorkspaceSectionComponent,
  ],
  templateUrl: './settings-modal.component.html',
  styleUrl: './settings-modal.component.scss',
})
export class SettingsModalComponent implements OnInit {
  readonly LucideSettings = LucideSettings;
  readonly LucideX = LucideX;

  readonly isDark  = signal(isDarkTheme(resolveTheme()));
  /** T-697: language shown in the dialog. Previewed live, persisted by Save, reverted on cancel. */
  readonly language = signal('');
  private initialLanguage = '';
  private readonly languagePreview = effect(() => {
    const lang = this.language();
    if (lang) untracked(() => this.i18n.previewLanguage(lang));
  });
  readonly isSharp = signal(resolveStyle() === 'sharp' || isNavyTheme(resolveTheme()));
  private initialTheme: Theme = resolveTheme();
  private initialStyle: 'rounded' | 'sharp' = resolveStyle();

  setTheme(theme: 'light' | 'dark'): void {
    const dark = theme === 'dark';
    applyTheme(settingsThemeKey(dark, this.isSharp()));
    this.isDark.set(dark);
  }

  setStyle(style: 'rounded' | 'sharp'): void {
    const sharp = style === 'sharp';
    applyStyle(style);
    applyTheme(settingsThemeKey(this.isDark(), sharp));
    this.isSharp.set(sharp);
  }

  private readonly api = inject(ElectronApiService);
  readonly state = inject(AppStateService);
  private readonly handoff = inject(AgentSwitchHandoffService);
  readonly ref = inject(DialogRef, { optional: true });
  private readonly dialog = inject(Dialog);
  readonly i18n = inject(I18nService);
  private readonly translate = inject(TranslateService);
  private readonly toast = inject(ToastService);
  /** Optional initial section, passed by the opener (e.g. the engram warning
   *  toast opens directly on 'memory'). */
  private readonly data = inject<{ section?: string } | null>(DIALOG_DATA, { optional: true });

  /** Active left-rail section. */
  readonly active = signal<string>('workspace');
  /** Section list for the shell, re-translated when the language changes
   *  (the language switcher lives in this very modal). */
  readonly sections = computed<ModalNavSection[]>(() => {
    this.i18n.currentLanguage();
    this.language(); // the previewed language also re-translates the rail
    return [
      { id: 'workspace', label: this.translate.instant('modals.settings.tab_workspace'), icon: LucideFolder },
      { id: 'execution', label: this.translate.instant('modals.settings.tab_execution'), icon: LucideRocket },
      { id: 'appearance', label: this.translate.instant('modals.settings.tab_appearance'), icon: LucidePalette },
      { id: 'memory', label: this.translate.instant('modals.settings.tab_memory'), icon: LucideCpu },
      { id: 'starter-kit', label: this.translate.instant('modals.settings.tab_starter_kit'), icon: LucideSparkles },
      { id: 'ui-tools', label: this.translate.instant('modals.settings.tab_ui_tools'), icon: LucideLayoutPanelLeft },
      { id: 'remote-control', label: this.translate.instant('modals.settings.tab_remote_control'), icon: LucideRadio },
    ];
  });
  readonly settingsMenuItems = computed<MenuActionItemDef[]>(() =>
    this.sections().map((item) => ({
      id: item.id,
      label: item.label,
      icon: item.icon,
    })),
  );

  activateSection(item: MenuActionItemDef): void {
    if (!item.id) return;
    this.active.set(item.id);
  }

  /** S-20: open the agent session import wizard on top of Settings. */
  openSessionImport(): void {
    this.dialog.open(SessionImportModalComponent, {
      width: 'min(46rem, calc(100vw - 2rem))',
      maxWidth: 'calc(100vw - 2rem)',
      height: 'min(34rem, calc(100vh - 2rem))',
      maxHeight: 'calc(100vh - 2rem)',
      panelClass: 'dv-dialog-panel',
      backdropClass: 'dv-dialog-backdrop',
      autoFocus: 'first-tabbable',
      restoreFocus: true,
    });
  }

  readonly workspaceForm = signal<WorkspaceForm>({
    workspaceRoot: '', ignoreFolders: '',
  });
  readonly agentForm = signal<AgentForm>({ model: 'default', reasoning: 'default', env: {} });
  readonly configPath = signal('');
  readonly saving = signal(false);
  private readonly persistedSnapshot = signal('');
  /** Baseline of the agent being VIEWED (id + its form); re-based on every view switch so merely looking at another agent never reads as an unsaved change. */
  private readonly persistedViewSnapshot = signal('');

  readonly agents = signal<DetectedAgentView[]>([]);
  /** The selected agent's view — carries its harness capabilities (S-30). */
  readonly selectedAgent = computed(() => this.agents().find((a) => a.id === this.selectedAgentId()));
  readonly loadingAgents = signal(true);
  /** The agent whose configuration is on screen (VIEWED); drives the model/effort/env form and the per-agent sections. */
  readonly selectedAgentId = signal<string>(DEFAULT_AGENT_ID);
  /** The agent Save will make the global default. Changed only by the radio (T-678). */
  readonly defaultAgentId = signal<string>(DEFAULT_AGENT_ID);
  readonly errorBanner = signal<string | null>(null);
  private persistedAgentId = DEFAULT_AGENT_ID;

  readonly currentSnapshot = computed(() => stableSettingsSnapshot({
    workspace: this.workspaceForm(),
    defaultAgentId: this.defaultAgentId(),
    memory: {
      enabled: this.memoryEnabled(),
      blockExternalMemory: this.memoryBlockExternal(),
    },
    uiTools: this.uiToolsEnabled(),
    autoContinue: this.autoContinueSessions(),
    crossAgent: this.crossAgent(),
    checkpoint: this.checkpoint(),
    guards: this.guards(),
    retention: this.retention(),
    remote: this.remoteForm(),
    // Appearance is applied live (localStorage) but reverts on close-without-save.
    // Tracking it here marks the form dirty so Save enables and commits it.
    appearance: { dark: this.isDark(), sharp: this.isSharp() },
    language: this.language(),
  }));
  private readonly viewSnapshot = computed(() => stableSettingsSnapshot({
    viewed: this.selectedAgentId(),
    agent: this.agentForm(),
  }));
  readonly hasChanges = computed(() => {
    const persisted = this.persistedSnapshot();
    return persisted !== '' && (
      this.currentSnapshot() !== persisted || this.viewSnapshot() !== this.persistedViewSnapshot()
    );
  });

  // ── Audit Log tab ─────────────────────────────────────────────────
  readonly auditEntries = signal<AuditEntry[]>([]);
  readonly auditLoading = signal(false);
  private auditLoaded = false;

  // ── Memory tab (S-1) — persisted toggles; the section UI lives in
  //    ds-settings-memory-section, bound through the two models below. ───────
  private currentMemory: MemoryConfig = { enabled: true, blockExternalMemory: true, engramImported: false };
  readonly memoryEnabled = signal(true);
  readonly memoryBlockExternal = signal(true);

  // ── Interface tools tab (S-25 F3.3) ───────────────────────────────────────
  // An absent entry means "use the run-mode default"; only an explicit `false`
  // withholds a tool. A preference can never WIDEN the policy.
  readonly uiToolsEnabled = signal<Partial<Record<UiToolName, boolean>>>({});

  /** S-56: workers of other agents (off by default). */
  readonly crossAgent = signal<CrossAgentConfig>({ ...DEFAULT_CROSS_AGENT_CONFIG });
  readonly checkpoint = signal<CheckpointSettings>({ ...DEFAULT_CHECKPOINT_SETTINGS });
  readonly guards = signal<GuardSettings>(normalizeGuardSettings(undefined));

  /** S-104: startup cleanup of old sessions. */
  readonly retention = signal<SessionRetentionSettings>({ ...DEFAULT_SESSION_RETENTION });

  /** Per-agent switch: resume a session cut short by the account's usage limit. */
  readonly autoContinueSessions = signal<Record<string, boolean>>({});

  /** S-3 F1.2: which ref session worktrees branch from. */
  readonly worktreeBaseRef = signal<'default-branch' | 'current'>('default-branch');

  // ── Remote control tab (E-DSK-14) — Telegram ──────────────────────────────
  private currentRemote: RemoteControlConfig = {
    allowShell: false,
    mirrorDesktop: false,
    allowFileSend: true,
    telegram: { enabled: false, botToken: '', chatId: '' },
  };
  readonly remoteForm = signal<RemoteForm>({
    enabled: false, botToken: '', chatId: '', allowShell: false, mirrorDesktop: false, allowFileSend: true,
  });
  /** Kept in the parent (two-way bound to the section) so save() can reflect
   *  the controller restart in the section's status pill. */
  readonly remoteStatus = signal<RemoteControlStatus>({ state: 'disabled' });

  async ngOnInit() {
    // Open directly on the requested section when the opener passed one.
    if (this.data?.section) this.active.set(this.data.section);

    const cfg = await this.api.getConfig();
    this.configPath.set(cfg.configPath ?? '');
    this.workspaceForm.set({
      workspaceRoot: cfg.workspaceRoot ?? '',
      ignoreFolders: (cfg.ignoreFolders ?? []).join(', '),
    });
    this.persistedAgentId = cfg.agentId ?? DEFAULT_AGENT_ID;
    this.selectedAgentId.set(this.persistedAgentId);
    this.defaultAgentId.set(this.persistedAgentId);
    this.hydrateAgentForm(cfg.agentId ?? DEFAULT_AGENT_ID, cfg.agentModels ?? {}, cfg.agentCliEnv ?? {});

    // S-3 F1.2: ref the session worktrees branch from.
    this.worktreeBaseRef.set(cfg.worktreeBaseRef ?? 'default-branch');

    // S-1: hydrate the memory toggles (the memory section handles engram
    // detection and the saved-memory browser itself when mounted).
    const mem = cfg.memory ?? this.currentMemory;
    this.currentMemory = mem;
    this.memoryEnabled.set(mem.enabled);
    this.memoryBlockExternal.set(mem.blockExternalMemory);

    // S-25 F3.3: absent config means "every tool at its mode default".
    this.uiToolsEnabled.set({ ...(cfg.uiTools?.enabled ?? {}) });
    this.autoContinueSessions.set({ ...(cfg.autoContinueSessions ?? {}) });
    this.crossAgent.set(normalizeCrossAgentConfig(cfg.crossAgent));
    this.checkpoint.set(normalizeCheckpointSettings(cfg.checkpoint));
    this.guards.set(normalizeGuardSettings(cfg.guards));
    this.retention.set(normalizeSessionRetention(cfg.sessionRetention));

    // E-DSK-14: hydrate the remote-control form (the remote section loads the
    // current connection status itself when mounted).
    const rc = cfg.remoteControl ?? this.currentRemote;
    this.currentRemote = rc;
    this.remoteForm.set({
      enabled: rc.telegram.enabled,
      botToken: rc.telegram.botToken,
      chatId: rc.telegram.chatId,
      allowShell: rc.allowShell,
      mirrorDesktop: rc.mirrorDesktop ?? false,
      allowFileSend: rc.allowFileSend ?? true,
    });

    this.initialTheme = settingsThemeKey(this.isDark(), this.isSharp());
    this.initialStyle = this.isSharp() ? 'sharp' : 'rounded';
    this.initialLanguage = this.i18n.currentLanguage();
    this.language.set(this.initialLanguage);
    this.persistedSnapshot.set(this.currentSnapshot());
    this.persistedViewSnapshot.set(this.viewSnapshot());

    // Revert the live preview if the user dismisses the dialog without
    // pressing Save (mat-dialog-close button, Esc, backdrop click).
    this.ref?.closed.subscribe((saved) => {
      if (saved === true) return;
      this.i18n.previewLanguage(this.initialLanguage);
      const currentTheme = settingsThemeKey(this.isDark(), this.isSharp());
      const currentStyle = this.isSharp() ? 'sharp' : 'rounded';
      if (currentTheme !== this.initialTheme) {
        applyTheme(this.initialTheme);
        this.isDark.set(isDarkTheme(this.initialTheme));
      }
      if (currentStyle !== this.initialStyle) {
        applyStyle(this.initialStyle);
        this.isSharp.set(this.initialStyle === 'sharp' || isNavyTheme(this.initialTheme));
      }
    });

    const cached = this.state.detectedAgents();
    if (cached !== null) {
      this.agents.set(cached);
      this.hydrateAgentForm(cfg.agentId ?? DEFAULT_AGENT_ID, cfg.agentModels ?? {}, cfg.agentCliEnv ?? {});
      this.loadingAgents.set(false);
    }

    this.api.listAgents()
      .then((detected) => {
        this.agents.set(detected);
        this.state.detectedAgents.set(detected);
        if (cached === null) this.hydrateAgentForm(cfg.agentId ?? DEFAULT_AGENT_ID, cfg.agentModels ?? {}, cfg.agentCliEnv ?? {});
      })
      .catch(() => { /* silent — cached view remains if available */ })
      .finally(() => { if (cached === null) this.loadingAgents.set(false); });
  }

  private hydrateAgentForm(
    agentId: string,
    models: Record<string, { model?: string; reasoning?: string }>,
    envs: Record<string, Record<string, string>>,
  ) {
    const prefs = models[agentId] ?? {};
    this.agentForm.set({
      model: prefs.model ?? 'default',
      reasoning: prefs.reasoning ?? 'default',
      env: { ...(envs[agentId] ?? {}) },
    });
  }

  /**
   * Row click: show this agent's configuration. It does NOT change the default (T-678): merely
   * looking used to flip the radio and leave "unsaved changes" behind.
   */
  async viewAgent(agentId: string) {
    if (agentId === this.selectedAgentId()) return;
    // Refuse to open non-selectable entries (planned / api / mcp / local-model). The main
    // process also rejects them via SelectAgentUseCase, but blocking here keeps the UI in sync.
    const target = this.agents().find((a) => a.id === agentId);
    if (target && !target.selectable) return;
    this.selectedAgentId.set(agentId);
    this.errorBanner.set(null);
    const cfg = await this.api.getConfig();
    this.hydrateAgentForm(agentId, cfg.agentModels ?? {}, cfg.agentCliEnv ?? {});
    // Hydrating the form for another agent is not an edit: re-base the view baseline.
    this.persistedViewSnapshot.set(this.viewSnapshot());
  }

  /** Radio: this agent becomes the global default on Save (and its configuration is shown). */
  async setDefaultAgent(agentId: string) {
    const target = this.agents().find((a) => a.id === agentId);
    if (target && !target.selectable) return;
    this.defaultAgentId.set(agentId);
    this.errorBanner.set(null);
    await this.viewAgent(agentId);
  }

  async save() {
    this.saving.set(true);
    this.errorBanner.set(null);
    try {
      // The memory section refreshes engramImported/engramImportedAt when the
      // user imports engram; re-read the persisted block so saving the toggles
      // preserves those fields.
      let persistedMemory = this.currentMemory;
      try {
        const latest = await this.api.getConfig();
        if (latest.memory) persistedMemory = latest.memory;
      } catch {
        /* fall back to the open-time snapshot */
      }

      const w = this.workspaceForm();
      await this.state.saveConfig({
        workspaceRoot: w.workspaceRoot.trim(),
        ignoreFolders: w.ignoreFolders.split(',').map((s) => s.trim()).filter(Boolean),
        // S-3 F1.2: worktree branching ref.
        worktreeBaseRef: this.worktreeBaseRef(),
        // S-1: persist the memory toggles, preserving engramImported/at.
        uiTools: { enabled: this.uiToolsEnabled() },
        autoContinueSessions: this.autoContinueSessions(),
        crossAgent: this.crossAgent(),
        checkpoint: this.checkpoint(),
        guards: this.guards(),
        sessionRetention: this.retention(),
        // S-1: persist the memory toggles, preserving engramImported/at.
        memory: {
          ...persistedMemory,
          enabled: this.memoryEnabled(),
          blockExternalMemory: this.memoryBlockExternal(),
        },
        // E-DSK-14: persist the remote-control settings.
        remoteControl: {
          allowShell: this.remoteForm().allowShell,
          mirrorDesktop: this.remoteForm().mirrorDesktop,
          allowFileSend: this.remoteForm().allowFileSend,
          telegram: {
            enabled: this.remoteForm().enabled,
            botToken: this.remoteForm().botToken.trim(),
            chatId: this.remoteForm().chatId.trim(),
          },
        },
      });

      // Re-read config and (re)start/stop the Telegram controller so the
      // change takes effect immediately without an app restart.
      try {
        this.remoteStatus.set(await this.api.remoteControlRestart());
      } catch {
        /* controller restart is best-effort; settings are already saved */
      }
      // Lock the dialog's revert target to the just-saved values so a quick
      // peek-then-close after save doesn't roll them back.
      this.initialTheme = settingsThemeKey(this.isDark(), this.isSharp());
      this.initialStyle = this.isSharp() ? 'sharp' : 'rounded';
      if (this.language() !== this.initialLanguage) {
        this.i18n.setLanguage(this.language());
        this.initialLanguage = this.language();
      }

      const agentId = this.defaultAgentId();
      const viewedId = this.selectedAgentId();
      // S-53: Settings sets the GLOBAL default, so the focused pane only changes agent
      // when it follows that default (no project/session agent of its own).
      const effectiveBefore = this.state.effectiveAgent();
      const followsDefault = effectiveBefore === null || effectiveBefore.source === 'global';
      const previousEffectiveId = this.state.effectiveAgentId() || this.persistedAgentId;
      const result = await this.api.selectAgent(agentId);

      if (!result.accepted) {
        this.defaultAgentId.set(this.persistedAgentId);
        void this.viewAgent(this.persistedAgentId);
        this.errorBanner.set(result.rejectedReason ?? this.translate.instant('modals.settings_ui.agent_select_failed'));
        return;
      }

      this.persistedAgentId = result.agentId;
      if (followsDefault) this.handoff.notify(previousEffectiveId, result.agentId);

      const af = this.agentForm();
      // The form belongs to the VIEWED agent, which may not be the default.
      await this.api.setAgentModel({
        agentId: viewedId,
        model: af.model === 'default' ? null : af.model,
        reasoning: af.reasoning === 'default' ? null : af.reasoning,
      });
      await this.api.setAgentEnv({ agentId: viewedId, env: af.env });

      this.persistedSnapshot.set(this.currentSnapshot());
      this.persistedViewSnapshot.set(this.viewSnapshot());
      this.ref?.close(true);
    } finally {
      this.saving.set(false);
    }
  }

  // ── Audit Log methods ────────────────────────────────────────────
  async loadAuditLog(): Promise<void> {
    if (this.auditLoaded) return;
    this.auditLoading.set(true);
    try {
      const entries = await this.api.readAuditLog(100);
      this.auditEntries.set(entries);
      this.auditLoaded = true;
    } finally {
      this.auditLoading.set(false);
    }
  }

  formatAuditTime(ts: number): string {
    return new Date(ts).toLocaleString();
  }

  async exportAuditLog(): Promise<void> {
    // The audit log lives in <userData>/audit.log. We do not have a dedicated
    // `getAuditLogPath()` IPC yet (tracked as a future enhancement), so for
    // now we show the entries count as confirmation that export was triggered.
    // When getAuditLogPath() is added, replace this with api.openPath(path).
    const entries = this.auditEntries();
    if (entries.length === 0) return;
    // Build a simple CSV blob and trigger a download in the renderer.
    const header = 'Time,Agent,Project,Tool';
    const rows = entries.map((e) =>
      [
        new Date(e.ts).toISOString(),
        JSON.stringify(e.agentId),
        JSON.stringify(e.project),
        JSON.stringify(e.tool),
      ].join(','),
    );
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'audit-log.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
}

function stableSettingsSnapshot(value: unknown): string {
  return JSON.stringify(value, (_key, nested) => {
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) return nested;
    return Object.keys(nested as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = (nested as Record<string, unknown>)[key];
        return acc;
      }, {});
  });
}
