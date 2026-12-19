import { DEFAULT_AGENT_ID } from '../../../../../../../shared/domain/agent';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, model, signal } from '@angular/core';
import type { DetectedAgentView } from '../../../../../../types/devia';
import { FormsModule } from '@angular/forms';
import { AlertComponent, ButtonComponent, ButtonToggleGroupComponent, CheckboxComponent, DialogService, IconComponent, InputComponent, SpinnerComponent, ToggleComponent, TooltipDirective } from '@devia/ui';
import { LucideDownload, LucidePin, LucideTrash2 } from '@lucide/angular';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import type { MemoryPendingView } from '../../../../../../../shared/domain/memory-approval';
import type { EngramDetectionResult, ImportEngramResult, MemoryScope, MemorySession, Observation } from '../../../../../../../shared/domain/memory';
import { AppStateService } from '../../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { engramErrorKey } from '../../utils/engram-error-key';

@Component({
  selector: 'ds-settings-memory-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    AlertComponent,
    ButtonComponent,
    ButtonToggleGroupComponent,
    CheckboxComponent,
    IconComponent,
    InputComponent,
    SpinnerComponent,
    ToggleComponent,
    TooltipDirective,
    TranslateModule,
  ],
  templateUrl: './settings-memory-section.component.html',
  styleUrl: './settings-memory-section.component.scss',
})
export class SettingsMemorySectionComponent implements OnInit {
  readonly LucideDownload = LucideDownload;
  readonly LucidePin = LucidePin;
  readonly LucideTrash2 = LucideTrash2;

  /** Persisted memory toggles — owned by the parent (snapshot/save). */
  readonly memoryEnabled = model(true);
  /**
   * Isolate the run to Devia's MCP servers (Claude `--strict-mcp-config`),
   * blocking ANY ambient external memory MCP — engram, mcp-memory-service, the
   * official memory server, hand-edited `.mcp.json`. Provider-neutral.
   */
  readonly memoryBlockExternal = model(true);
  /**
   * S-73: what an agent saves with `mem_save` waits for the user's approval.
   * Applies from the next run; owned by the parent like the other toggles.
   */
  readonly requireApproval = model(true);
  readonly selectedAgentId = input(DEFAULT_AGENT_ID);

  private readonly api = inject(ElectronApiService);
  private readonly state = inject(AppStateService);
  private readonly dialogs = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  readonly i18n = inject(I18nService);

  /**
   * Single user-facing control mapping the two booleans to a memory provider:
   *   devia    → Devia's internal memory ON  + external isolated (recommended).
   *   external → Devia OFF + external memory MCP allowed to run (Claude/OpenCode only).
   *   none     → Devia OFF + external isolated (no memory).
   */
  readonly memoryProvider = computed<'devia' | 'external' | 'none'>(() => {
    if (this.memoryEnabled()) return 'devia';
    return this.memoryBlockExternal() ? 'none' : 'external';
  });
  setMemoryProvider(provider: string): void {
    const p = provider as 'devia' | 'external' | 'none';
    this.memoryEnabled.set(p === 'devia');
    this.memoryBlockExternal.set(p !== 'external');
  }
  readonly memoryProviderItems = computed(() => {
    this.i18n.currentLanguage();
    return [
      { id: 'devia',    label: this.translate.instant('modals.settings.memory_provider_devia') },
      { id: 'external', label: this.translate.instant('modals.settings.memory_provider_external') },
      { id: 'none',     label: this.translate.instant('modals.settings.memory_provider_none') },
    ];
  });
  readonly engramDetection = signal<EngramDetectionResult | null>(null);
  readonly engramImporting = signal(false);
  readonly engramImportResult = signal<ImportEngramResult | null>(null);
  readonly engramImportedAt = signal<number | null>(null);
  /** The selected agent's view; its `harness` comes from the agent's mapper. */
  readonly selectedAgent = input<DetectedAgentView | undefined>(undefined);
  /** External-memory isolation needs a CLI that can load ONLY Devia's MCP
   *  servers; the agent's mapper says whether it can (S-30 contract A). An agent
   *  without MCP at all has nothing to isolate, so no warning for it. */
  readonly externalBlockUnsupportedAgent = computed(() => {
    const harness = this.selectedAgent()?.harness;
    return harness !== undefined && harness.mcp !== 'none' && !harness.isolatesExternalMcp;
  });
  /** Exposed so the template can map an import error reason to an i18n key. */
  readonly engramErrorKey = engramErrorKey;

  // ── Memory management panel (E-DSK-13 #320) ───────────────────────────────
  // Defaults to the ACTIVE project's project-scope store (where the agent's
  // `mem_save` lands by default), with a toggle to the cross-project personal
  // store. Falls back to personal when no project is selected.
  readonly memoryItems = signal<Observation[]>([]);
  /** Recent session summaries — the bulk of a project's memory is auto-captured
   *  run summaries, not observations, so the panel surfaces them as history. */
  readonly memorySessions = signal<MemorySession[]>([]);
  readonly memorySearchQuery = signal('');

  /** Path of the currently selected project (null when none). */
  readonly activeProjectPath = computed(() => this.state.selectedProject());
  /** Basename of the active project path, shown in the "memoria proyecto: X"
   *  label. Computed in the renderer (no Node `path` available here). */
  readonly activeProjectName = computed<string | null>(() => {
    const p = this.activeProjectPath();
    if (!p) return null;
    const parts = p.split(/[\\/]+/).filter(Boolean);
    return parts.length ? (parts[parts.length - 1] ?? null) : p;
  });
  /** Which store the saved-memory panel reads. 'project' when a project is
   *  active, else 'personal'. Set in ngOnInit once the project is known. */
  readonly memoryViewScope = signal<MemoryScope>('personal');
  readonly memoryScopeItems = computed(() => {
    this.i18n.currentLanguage();
    return [
      { id: 'project',  label: this.translate.instant('modals.settings.memory_scope_project') },
      { id: 'personal', label: this.translate.instant('modals.settings.memory_scope_personal') },
    ];
  });

  // ── Pending proposals (S-73) ──────────────────────────────────────────────
  readonly pending = signal<MemoryPendingView[]>([]);
  readonly pendingCount = computed(() => this.pending().length);
  readonly pendingSelected = signal<ReadonlySet<string>>(new Set<string>());
  /** The proposal being edited before approval, or null. */
  readonly pendingEdit = signal<{ id: string; title: string; content: string } | null>(null);
  /** Why the last edit was not saved ('refused': empty or over the caps), or null. */
  readonly pendingError = signal<'refused' | null>(null);

  async loadPending(): Promise<void> {
    try {
      this.pending.set(await this.api.memoryPendingList(this.memoryScopeArgs()));
    } catch {
      this.pending.set([]);
    }
    // A decided proposal can no longer be selected or edited.
    const ids = new Set(this.pending().map((p) => p.id));
    this.pendingSelected.update((sel) => new Set([...sel].filter((id) => ids.has(id))));
    if (this.pendingEdit() && !ids.has(this.pendingEdit()?.id ?? '')) this.pendingEdit.set(null);
  }

  togglePendingSelected(id: string): void {
    this.pendingSelected.update((sel) => {
      const next = new Set(sel);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // ── Unreviewed agent session summaries (S-74) ─────────────────────────────
  readonly unreviewedSessionCount = computed(() => this.memorySessions().filter((s) => s.unreviewed === true).length);

  async reviewSession(s: MemorySession, action: 'approve' | 'discard'): Promise<void> {
    await this.reviewSessions([s], action);
  }

  /** Every summary the list shows as unreviewed, never a reviewed one. */
  async reviewAllSessions(action: 'approve' | 'discard'): Promise<void> {
    await this.reviewSessions(this.memorySessions().filter((s) => s.unreviewed === true), action);
  }

  /** A decision binds to the version shown (`endedAt`): text an agent rewrote since is refused as stale and the list reloads. */
  private async reviewSessions(sessions: MemorySession[], action: 'approve' | 'discard'): Promise<void> {
    if (sessions.length === 0) return;
    try {
      await this.api.memorySessionReview({
        ...this.memoryScopeArgs(),
        items: sessions.map((s) => ({ id: s.id, ...(s.endedAt !== undefined && { endedAt: s.endedAt }) })),
        action,
      });
    } finally {
      await this.loadMemoryItems();
    }
  }

  async approvePending(p: MemoryPendingView): Promise<void> {
    await this.decide(() => this.api.memoryPendingApprove({ ...this.memoryScopeArgs(), items: [{ id: p.id }] }));
  }

  async rejectPending(p: MemoryPendingView): Promise<void> {
    await this.decide(() => this.api.memoryPendingReject({ ...this.memoryScopeArgs(), ids: [p.id] }));
  }

  async approveSelectedPending(): Promise<void> {
    const items = [...this.pendingSelected()].map((id) => ({ id }));
    if (items.length === 0) return;
    await this.decide(() => this.api.memoryPendingApprove({ ...this.memoryScopeArgs(), items }));
  }

  async rejectSelectedPending(): Promise<void> {
    const ids = [...this.pendingSelected()];
    if (ids.length === 0) return;
    await this.decide(() => this.api.memoryPendingReject({ ...this.memoryScopeArgs(), ids }));
  }

  startEditPending(p: MemoryPendingView): void {
    this.pendingError.set(null);
    this.pendingEdit.set({ id: p.id, title: p.title, content: p.content });
  }

  cancelEditPending(): void {
    this.pendingError.set(null);
    this.pendingEdit.set(null);
  }

  async saveEditedPending(): Promise<void> {
    const e = this.pendingEdit();
    if (!e) return;
    const result = await this.decide(() => this.api.memoryPendingApprove({ ...this.memoryScopeArgs(), items: [{ id: e.id, title: e.title, content: e.content }] }));
    // A refused edit (empty or over the caps) stays open with a message: nothing is lost silently.
    const refused = (result as { refused?: string[] } | undefined)?.refused ?? [];
    if (refused.includes(e.id)) {
      this.pendingError.set('refused');
      return;
    }
    this.pendingError.set(null);
    this.pendingEdit.set(null);
  }

  private async decide(call: () => Promise<unknown>): Promise<unknown> {
    try {
      return await call();
    } finally {
      // An approval adds an observation: refresh both lists.
      await this.loadPending();
      await this.loadMemoryItems();
    }
  }

  ngOnInit(): void {
    this.destroyRef.onDestroy(this.api.onMemoryPendingChanged(() => void this.loadPending()));
    // Hydrate the last-import timestamp from the persisted config and probe
    // for an engram install (both best-effort, as the pre-split modal did).
    void this.api.getConfig()
      .then((cfg) => this.engramImportedAt.set(cfg.memory?.engramImportedAt ?? null))
      .catch(() => { /* best-effort; leave null */ });
    void this.api.detectEngram()
      .then((d) => this.engramDetection.set(d))
      .catch(() => { /* detection is best-effort; leave null */ });
    // Show the active project's memory by default — that's where the agent's
    // `mem_save` lands; personal stays one toggle away.
    this.memoryViewScope.set(this.activeProjectPath() ? 'project' : 'personal');
    void this.loadMemoryItems();
    void this.loadPending();
  }

  /** Builds the scope/projectPath args for the memory bridge calls. Project
   *  scope needs the active path; with no project we degrade to personal. */
  private memoryScopeArgs(): { scope: MemoryScope; projectPath?: string } {
    if (this.memoryViewScope() === 'project') {
      const path = this.activeProjectPath();
      if (path) return { scope: 'project', projectPath: path };
    }
    return { scope: 'personal' };
  }

  setMemoryViewScope(scope: string): void {
    this.memoryViewScope.set(scope as MemoryScope);
    this.memorySearchQuery.set('');
    void this.loadMemoryItems();
    void this.loadPending();
  }

  private async loadMemoryItems(): Promise<void> {
    const args = this.memoryScopeArgs();
    try {
      this.memoryItems.set(await this.api.listMemory({ ...args, limit: 50 }));
    } catch {
      this.memoryItems.set([]);
    }
    try {
      this.memorySessions.set(await this.api.listMemorySessions({ ...args, limit: 50 }));
    } catch {
      this.memorySessions.set([]);
    }
  }

  async runMemorySearch(): Promise<void> {
    const query = this.memorySearchQuery().trim();
    if (!query) { await this.loadMemoryItems(); return; }
    try {
      const hits = await this.api.searchMemory({ query, ...this.memoryScopeArgs(), limit: 50 });
      this.memoryItems.set(hits.map((h) => h.observation));
    } catch {
      this.memoryItems.set([]);
    }
  }

  async togglePin(obs: Observation): Promise<void> {
    const updated = await this.api.setMemoryPinned({ id: obs.id, pinned: !obs.pinned, ...this.memoryScopeArgs() });
    if (updated) this.memoryItems.update((list) => list.map((o) => (o.id === obs.id ? updated : o)));
  }

  async forgetObservation(obs: Observation): Promise<void> {
    const ok = await this.api.forgetMemory({ id: obs.id, ...this.memoryScopeArgs() });
    if (ok) this.memoryItems.update((list) => list.filter((o) => o.id !== obs.id));
  }

  async clearAllMemory(): Promise<void> {
    const ok = await firstValueFrom(
      this.dialogs.confirm({
        title: this.translate.instant('modals.settings.memory_clear_title'),
        message: this.translate.instant('modals.settings.memory_clear_message'),
        confirmLabel: this.translate.instant('modals.settings.memory_clear_confirm'),
        cancelLabel: this.translate.instant('modals.settings.cancel'),
        danger: true,
      }),
    );
    if (!ok) return;
    await this.api.clearMemory({ ...this.memoryScopeArgs() });
    this.memoryItems.set([]);
    this.memorySessions.set([]);
  }

  /** Detect + import engram memory into Devia's personal store (S-1).
   *  The import marks `config.memory.engramImported(At)` in the main process;
   *  the parent re-reads the persisted memory block at save time. */
  async doImportEngram(): Promise<void> {
    if (this.engramImporting()) return;
    this.engramImporting.set(true);
    try {
      const r = await this.api.importEngram();
      this.engramImportResult.set(r);
      if (r.ok) this.engramImportedAt.set(Date.now());
    } finally {
      this.engramImporting.set(false);
    }
  }

  formatImportedAt(ts: number): string {
    return new Date(ts).toLocaleString();
  }
}
