import {
  ChangeDetectionStrategy, Component, computed, inject, input, output, signal,
} from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LucidePencil, LucidePlay, LucideTrash2 } from '@lucide/angular';
import { ButtonComponent, ButtonToggleGroupComponent, IconComponent, SpinnerComponent } from '@devia/ui';
import { ElectronApiService } from '../../../../core/services/electron-api.service';
import { ALL_AGENTS } from '../../models/mcp-form.model';
import { exposureChoice, isExposureChoice, type McpExposureChoice } from '../../models/mcp-exposure.model';
import type { McpAgentId, McpProbeResult, McpServerView } from '../../../../../types/devia';

/**
 * "Instaladas" tab: project/global server sidebar + detail panel with
 * per-agent chips, probe and remove. Probe results live in tab-local
 * state - reopening the modal forgets them. The user clicks "Probar"
 * explicitly so opening the modal doesn't fork N child processes.
 */
@Component({
  selector: 'ds-mcp-installed-tab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, ButtonToggleGroupComponent, IconComponent, SpinnerComponent, TranslateModule],
  templateUrl: './mcp-installed-tab.component.html',
  styleUrl: './mcp-installed-tab.component.scss',
})
export class McpInstalledTabComponent {
  private readonly api = inject(ElectronApiService);
  private readonly translate = inject(TranslateService);

  readonly LucidePencil = LucidePencil;
  readonly LucidePlay = LucidePlay;
  readonly LucideTrash2 = LucideTrash2;

  readonly servers = input.required<McpServerView[]>();
  readonly projectPath = input<string | undefined>(undefined);
  readonly loading = input.required<boolean>();

  readonly removeRequested = output<McpServerView>();
  /** T-562: the user wants to edit this server. */
  readonly editRequested = output<McpServerView>();
  /** S-50: the user switched a server between direct and code mode. */
  readonly exposureChanged = output<{ server: McpServerView; exposure: McpExposureChoice }>();

  /** `keyOf` the server: the project and the global list may use the same id. */
  readonly selectedKey = signal<string | null>(null);
  readonly projectServers = computed(() => this.servers().filter((s) => s.scope === 'project'));
  readonly globalServers = computed(() => this.servers().filter((s) => s.scope === 'global'));
  readonly selectedServer = computed(() => {
    const all = this.servers();
    if (all.length === 0) return null;
    return all.find((server) => this.keyOf(server) === this.selectedKey()) ?? all[0];
  });
  readonly probeResults = signal<Record<string, McpProbeResult>>({});

  keyOf(server: McpServerView): string {
    return `${server.scope}:${server.id}`;
  }

  /** T-691: installed != connected. Without a probe we do not know, so we do not claim it. */
  statusOf(server: McpServerView): 'unchecked' | 'connected' | 'error' {
    const probe = this.probeResults()[this.keyOf(server)];
    if (!probe) return 'unchecked';
    return probe.ok ? 'connected' : 'error';
  }

  readonly exposureItems = computed(() => [
    { id: 'direct', label: this.translate.instant('mcp.modal.exposure_direct') },
    { id: 'codemode', label: this.translate.instant('mcp.modal.exposure_codemode') },
  ]);

  exposureOf(server: McpServerView): McpExposureChoice {
    return exposureChoice(server);
  }

  setExposure(server: McpServerView, value: string): void {
    if (!isExposureChoice(value) || value === exposureChoice(server)) return;
    this.exposureChanged.emit({ server, exposure: value });
  }

  agentLabel(id: McpAgentId): string {
    return ALL_AGENTS.find((a) => a.id === id)?.label ?? id;
  }

  async probe(server: McpServerView): Promise<void> {
    const result = await this.api.mcpProbe(server.id, server.scope === 'project' ? this.projectPath() : undefined);
    this.probeResults.update((r) => ({ ...r, [this.keyOf(server)]: result }));
  }
}
