import {
  ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal,
} from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
  LucideZap, LucideNetwork, LucideStore, LucideSlidersHorizontal, LucidePlus,
} from '@lucide/angular';
import { firstValueFrom } from 'rxjs';
import {
  ButtonComponent, DIALOG_DATA, DialogRef, DialogService, IconComponent,
} from '@devia/ui';
import { ElectronApiService } from '../../core/services/electron-api.service';
import { ToastService } from '../../core/services/toast.service';
import { ModalShellComponent, type ModalNavSection } from '../../shared/components/modal-shell/modal-shell.component';
import { MCP_CATALOG } from './catalog';
import { ALL_AGENTS, emptyForm, formFromConfig, parseEnv, splitArgs, type FormState, type McpInstallRequest } from './models/mcp-form.model';
import { McpInstalledTabComponent } from './components/mcp-installed-tab/mcp-installed-tab.component';
import { McpCatalogTabComponent } from './components/mcp-catalog-tab/mcp-catalog-tab.component';
import { AuditFindingsComponent, type AuditGroup } from '../../shared/components/audit-findings/audit-findings.component';
import { needsConfirmation } from '../../../../shared/domain/install-audit';
import { McpCustomFormComponent } from './components/mcp-custom-form/mcp-custom-form.component';
import type { AuditFinding } from '../../../../shared/domain/install-audit';
import type {
  McpCatalogEntry,
  McpInstallResult,
  McpServerView,
} from '../../../types/devia';

/**
 * MCP server manager modal (#273).
 *
 * Three tabs mirroring the skills modal pattern:
 *   - Instaladas - list with per-agent chips + probe / remove.
 *   - Catálogo   - Devia-curated catalog (8 stdio servers).
 *   - Personalizada - manual command + args + env form.
 *
 * The parent owns the shell wiring, the servers list (refresh + live
 * mcp-list-changed subscription) and the install/remove IPC
 * orchestration; each tab body lives in its own subcomponent.
 */

export interface McpModalData {
  /** Active project path (when one is selected). Used for project-
   *  scope installs. Empty string disables the scope toggle. */
  projectPath: string;
}

@Component({
  selector: 'ds-mcp-modal',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ButtonComponent, IconComponent,
    TranslateModule, ModalShellComponent,
    McpInstalledTabComponent, McpCatalogTabComponent, McpCustomFormComponent, AuditFindingsComponent],
  templateUrl: './mcp-modal.component.html',
  styleUrl: './mcp-modal.component.scss',
})
export class McpModalComponent {
  private readonly api = inject(ElectronApiService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly dialogs = inject(DialogService);
  private readonly destroyRef = inject(DestroyRef);
  readonly data = inject<McpModalData>(DIALOG_DATA);
  readonly ref = inject(DialogRef, { optional: true });

  readonly LucideZap = LucideZap;
  readonly LucidePlus = LucidePlus;

  readonly catalog = MCP_CATALOG;

  readonly loading = signal<boolean>(true);
  readonly installing = signal<boolean>(false);
  readonly active = signal<string>('installed');
  readonly sections = computed<ModalNavSection[]>(() => [
    { id: 'installed', label: this.translate.instant('mcp.modal.tab_installed'), icon: LucideNetwork },
    { id: 'catalog', label: this.translate.instant('mcp.modal.tab_catalog'), icon: LucideStore },
    { id: 'custom', label: this.translate.instant('mcp.modal.tab_custom'), icon: LucideSlidersHorizontal },
  ]);
  readonly servers = signal<McpServerView[]>([]);

  readonly form = signal<FormState>(emptyForm(this.data.projectPath));

  /** T-562: id of the installed server the form is editing, or null when it adds a new one. */
  readonly editingId = signal<string | null>(null);

  /** S-72: what the audit found in the server about to be installed, until the user decides. */
  readonly review = signal<{ request: McpInstallRequest; groups: AuditGroup[]; blocked: boolean } | null>(null);
  readonly reviewAcknowledged = signal<ReadonlySet<string>>(new Set<string>());
  readonly canConfirmReview = computed(() => {
    const r = this.review();
    const ack = this.reviewAcknowledged();
    return r !== null && !this.installing() && r.groups.every((g) => needsConfirmation(g.findings).every((f) => ack.has(f.id)));
  });

  readonly canInstallCustom = computed(() => {
    const f = this.form();
    return f.id.length > 0
      && f.name.length > 0
      && f.command.length > 0
      && f.agents.size > 0;
  });

  constructor() {
    void this.refresh();
    const unsubscribeMcp = this.api.onMcpListChanged(() => void this.refresh());
    this.destroyRef.onDestroy(unsubscribeMcp);
  }

  async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      const list = await this.api.mcpList(this.data.projectPath);
      this.servers.set(list);
    } finally {
      this.loading.set(false);
    }
  }

  async remove(server: McpServerView): Promise<void> {
    const ok = await firstValueFrom(
      this.dialogs.confirm({
        title: this.translate.instant('mcp.modal.remove_confirm_title'),
        message: this.translate.instant('mcp.modal.remove_confirm_message', { name: server.name }),
        confirmLabel: this.translate.instant('mcp.modal.remove'),
        cancelLabel: this.translate.instant('common.cancel'),
        danger: true,
      }),
    );
    if (!ok) return;
    const result = await this.api.mcpRemove(
      server.id,
      server.scope === 'project' ? this.data.projectPath : undefined,
    );
    if (result.ok) {
      this.toast.show(this.translate.instant('mcp.modal.remove_ok'), { kind: 'success' });
      await this.refresh();
    } else {
      this.toast.show(result.error ?? this.translate.instant('common.error'), { kind: 'error' });
    }
  }

  /** S-50: direct ⇄ code mode. The main process re-syncs the agents' files. */
  async setExposure(server: McpServerView, exposure: 'direct' | 'codemode'): Promise<void> {
    const result = await this.api.mcpSetExposure(
      server.id,
      exposure,
      server.scope === 'project' ? this.data.projectPath : undefined,
    );
    if (result.ok) {
      this.toast.show(this.translate.instant('mcp.modal.exposure_saved'), { kind: 'success' });
    } else {
      this.toast.show(result.error ?? this.translate.instant('common.error'), { kind: 'error' });
    }
    await this.refresh();
  }

  /** T-562: open the form with the stored server, credentials included (they are ones the user typed). */
  async edit(server: McpServerView): Promise<void> {
    const config = await this.api.mcpGet(server.id, server.scope === 'project' ? this.data.projectPath : undefined);
    if (config === null) {
      this.toast.show(this.translate.instant('mcp.modal.edit_missing'), { kind: 'error' });
      await this.refresh();
      return;
    }
    this.form.set(formFromConfig(config));
    this.editingId.set(config.id);
    this.active.set('custom');
  }

  cancelEdit(): void {
    this.editingId.set(null);
    this.form.set(emptyForm(this.data.projectPath));
    this.active.set('installed');
  }

  openCatalogInstall(entry: McpCatalogEntry): void {
    this.editingId.set(null);
    const requiredEnvKeys = entry.requiredEnvKeys ?? [];
    this.form.set({
      id: entry.slug,
      name: entry.name,
      description: entry.description,
      command: entry.command,
      argsText: entry.args.join(' '),
      envText: requiredEnvKeys.map((k) => `${k}=`).join('\n'),
      agents: new Set(entry.defaultAgents ?? ALL_AGENTS.map((a) => a.id)),
      scope: 'global',
      source: entry.source,
      requiredEnv: Object.fromEntries(requiredEnvKeys.map((k) => [k, ''])),
      requiredEnvKeys,
    });
    this.active.set('custom');
  }

  async installCustom(): Promise<void> {
    const f = this.form();
    const env = parseEnv(f.envText);
    const request: McpInstallRequest = {
      id: f.id,
      name: f.name,
      ...(f.description !== '' && { description: f.description }),
      command: f.command,
      args: splitArgs(f.argsText),
      ...(env !== null && { env }),
      // Editing: what the form does not show must survive the save.
      ...(f.allowedEnvKeys !== undefined && { allowedEnvKeys: f.allowedEnvKeys }),
      ...(f.enabled !== undefined && { enabled: f.enabled }),
      agents: Array.from(f.agents),
      scope: f.scope,
      source: f.source,
      ...(f.scope === 'project' && this.data.projectPath !== '' && {
        projectPath: this.data.projectPath,
      }),
    };
    // S-72: audit first; anything flagged waits for the user. Main audits again on install.
    this.installing.set(true);
    try {
      const audit = await this.api.mcpAudit(request);
      if (audit.ok && audit.findings.some((f) => f.level !== 'info')) {
        this.showReview(request, audit.findings, false);
        this.installing.set(false);
        return;
      }
    } catch {
      /* mcp:install audits again in main and decides */
    }
    await this.doInstall(request);
  }

  private showReview(request: McpInstallRequest, findings: AuditFinding[], blocked: boolean): void {
    this.reviewAcknowledged.set(new Set<string>());
    this.review.set({ request, groups: [{ label: request.name || request.id, findings }], blocked });
  }

  confirmReview(): void {
    const r = this.review();
    if (!r || !this.canConfirmReview()) return;
    void this.doInstall({ ...r.request, acknowledged: Array.from(this.reviewAcknowledged()) });
  }

  cancelReview(): void {
    if (this.installing()) return;
    this.review.set(null);
  }

  private async doInstall(request: McpInstallRequest): Promise<void> {
    const wasEditing = this.editingId() !== null;
    this.installing.set(true);
    try {
      const result = await this.api.mcpInstall(request);
      if (result.blocked && result.findings && result.findings.length > 0) {
        this.showReview(request, result.findings, true);
      } else if (result.ok) {
        this.review.set(null);
        this.toast.show(this.translate.instant(wasEditing ? 'mcp.modal.edit_ok' : 'mcp.modal.install_ok'), { kind: 'success' });
        this.editingId.set(null);
        this.form.set(emptyForm(this.data.projectPath));
        this.active.set('installed');
        await this.refresh();
      } else {
        logMcpInstallFailure(request, result);
        this.toast.show(result.error ?? this.translate.instant('common.error'), { kind: 'error' });
      }
    } catch (error) {
      logMcpInstallException(request, error);
      const message = error instanceof Error ? error.message : String(error);
      this.toast.show(message, { kind: 'error' });
    } finally {
      this.installing.set(false);
    }
  }
}

function logMcpInstallFailure(request: McpInstallRequest, result: McpInstallResult): void {
  console.error('[mcp:install] failed', {
    request: sanitizeMcpInstallRequest(request),
    result,
  });
}

function logMcpInstallException(request: McpInstallRequest, error: unknown): void {
  console.error('[mcp:install] threw', {
    request: sanitizeMcpInstallRequest(request),
    error,
  });
}

function sanitizeMcpInstallRequest(request: McpInstallRequest): Omit<McpInstallRequest, 'env'> & { envKeys?: string[] } {
  const { env, ...rest } = request;
  return {
    ...rest,
    ...(env !== undefined && { envKeys: Object.keys(env) }),
  };
}
