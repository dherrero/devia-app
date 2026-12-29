import { LOCAL_MODEL_AGENTS, LOCAL_MODEL_PREFIX, withLocalModels } from '../../../../../../../shared/domain/local-model';
import { DEFAULT_AGENT_ID } from '../../../../../../../shared/domain/agent';
import { ChangeDetectionStrategy, Component, OnDestroy, computed, effect, inject, input, model, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AlertComponent, ButtonComponent, IconComponent, InputComponent, SelectComponent, ToggleComponent, TooltipDirective } from '@devia/ui';
import { LucideChevronRight, LucideInfo, LucidePlay, LucideSearch } from '@lucide/angular';
import { TranslateModule } from '@ngx-translate/core';
import type { DetectedAgentView } from '../../../../../../types/devia';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import type { AgentForm } from '../../models/settings-forms.model';
import { DEFAULT_CROSS_AGENT_CONFIG, type CrossAgentConfig } from '../../../../../../../shared/domain/cross-agent-config';
import { BUILTIN_GUARDS, EDIT_WITHOUT_READ, normalizeGuardSettings, type GuardSettings } from '../../../../../../../shared/domain/guards';
import { DEFAULT_CHECKPOINT_SETTINGS, type CheckpointSettings } from '../../../../../../../shared/domain/checkpoint';
import { SettingsAgentLocalModelComponent, type LocalServerDraft, type LocalServerSource } from '../settings-agent-local-model/settings-agent-local-model.component';
import { SettingsDualReviewSectionComponent } from '../settings-dual-review-section/settings-dual-review-section.component';
import { SettingsWorkerRolesSectionComponent } from '../settings-worker-roles-section/settings-worker-roles-section.component';
import { agentTestVerdict, filterVisibleAgents, getNextAgentPanelState, patchCheckpoint, patchCrossAgent, patchGuards, type CheckpointPatch, type CrossAgentPatch, type GuardsPatch } from './settings-execution-section.utils';

@Component({
  selector: 'ds-settings-execution-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, SettingsAgentLocalModelComponent, SettingsDualReviewSectionComponent, SettingsWorkerRolesSectionComponent, AlertComponent, ButtonComponent, IconComponent, InputComponent, SelectComponent, ToggleComponent, TooltipDirective, TranslateModule],
  templateUrl: './settings-execution-section.component.html',
  styleUrl: './settings-execution-section.component.scss',
})
export class SettingsExecutionSectionComponent implements OnDestroy {
  readonly LucidePlay = LucidePlay;
  readonly LucideSearch = LucideSearch;
  readonly LucideChevronRight = LucideChevronRight;
  readonly LucideInfo = LucideInfo;

  readonly agents = input<DetectedAgentView[]>([]);
  readonly loadingAgents = input(true);
  /** The agent whose configuration is on screen (VIEWED). Clicking a row only changes this. */
  readonly selectedAgentId = input(DEFAULT_AGENT_ID);
  /** S-69: the selected project, for the per-project dual review setting. */
  readonly project = input('');
  /** The agent that will be the global default (radio). Only the radio changes it (T-678). */
  readonly defaultAgentId = input(DEFAULT_AGENT_ID);
  readonly agentForm = model.required<AgentForm>();
  readonly autoContinueSessions = model<Record<string, boolean>>({});
  /** S-56: workers of other agents. Two-way with the modal, saved by its Save button. */
  readonly crossAgent = model<CrossAgentConfig>({ ...DEFAULT_CROSS_AGENT_CONFIG });
  /** S-70: suggest a clean cut at the kanban's natural boundaries. Two-way with the modal. */
  readonly checkpoint = model<CheckpointSettings>({ ...DEFAULT_CHECKPOINT_SETTINGS });
  /** Emits the clicked row's agent id: the parent loads that agent's form (guards +
   *  re-hydration) WITHOUT touching the default. */
  readonly agentSelected = output<string>();
  /** Emits when the user picks the radio: this agent becomes the global default. */
  readonly agentDefaultSelected = output<string>();
  /** S-71: guards on tool calls. Two-way with the modal. */
  readonly guards = model<GuardSettings>(normalizeGuardSettings(undefined));
  readonly guardRuleIds = [...BUILTIN_GUARDS.map((r) => r.id), EDIT_WITHOUT_READ];
  /** S-118: each agent's local server as edited; `null` = none. Only agents that support one have a key. */
  readonly localDrafts = model<Record<string, LocalServerDraft | null>>({});
  readonly localModelAgents = LOCAL_MODEL_AGENTS;
  /** S-20: open the agent session import wizard (shown for agents with an importer). */
  readonly importSessions = output<void>();

  private readonly api = inject(ElectronApiService);

  readonly testing = signal(false);
  readonly agentSearch = signal('');
  readonly expandedAgentId = signal<string | null>(null);
  readonly envExpanded = signal(false);
  private readonly agentSearchQuery = signal('');
  private agentSearchDebounceId: ReturnType<typeof setTimeout> | null = null;
  // REV-TS-CLI-13-03: testResult is now a full DetectedAgentView (returned by
  // the agent:test IPC) so the UI can display authStatus, diagnostic, etc.
  readonly testResult = signal<DetectedAgentView | null>(null);
  /** T-690: "binary runs" and "ready to use" are told apart. */
  readonly testVerdict = computed(() => {
    const r = this.testResult();
    return r ? agentTestVerdict(r) : null;
  });
  // UC-FIX-017: tracks which secret keys are in edit mode (masked → editable).
  private readonly secretEditKeys = signal<Set<string>>(new Set());

  readonly selectedAgent = computed(() =>
    this.agents().find((a) => a.id === this.selectedAgentId()) ?? null,
  );
  readonly visibleAgents = computed(() => {
    return filterVisibleAgents(this.agents(), this.selectedAgentId(), this.agentSearchQuery());
  });

  constructor() {
    // The pre-split code cleared these whenever a different agent was
    // accepted; mirror that by resetting when the bound selection changes.
    effect(() => {
      const selectedAgentId = this.selectedAgentId();
      this.expandedAgentId.set(selectedAgentId);
      this.envExpanded.set(false);
      this.testResult.set(null);
      this.secretEditKeys.set(new Set());
    });
  }

  ngOnDestroy(): void {
    if (this.agentSearchDebounceId !== null) {
      clearTimeout(this.agentSearchDebounceId);
    }
  }

  onAgentSearchChange(value: string): void {
    this.agentSearch.set(value);
    if (this.agentSearchDebounceId !== null) {
      clearTimeout(this.agentSearchDebounceId);
    }
    this.agentSearchDebounceId = setTimeout(() => {
      this.agentSearchQuery.set(value);
      this.agentSearchDebounceId = null;
    }, 120);
  }

  selectAgent(agent: DetectedAgentView): void {
    if (!agent.selectable) return;

    const nextPanelState = getNextAgentPanelState(
      this.selectedAgentId(),
      this.expandedAgentId(),
      agent.id,
    );
    this.expandedAgentId.set(nextPanelState.expandedAgentId);
    if (nextPanelState.resetEnv) {
      this.envExpanded.set(false);
    }

    if (nextPanelState.emitSelection) {
      this.agentSelected.emit(agent.id);
    }
  }

  /** The radio is the ONLY control that changes the default agent (T-678). */
  chooseDefault(agent: DetectedAgentView, event: Event): void {
    event.stopPropagation();
    if (!agent.selectable) return;
    this.agentDefaultSelected.emit(agent.id);
  }

  toggleEnv(): void {
    this.envExpanded.update((expanded) => !expanded);
  }

  updateAgentForm<K extends keyof Omit<AgentForm, 'env'>>(key: K, value: AgentForm[K]): void {
    this.agentForm.update((form) => ({ ...form, [key]: value }));
  }

  /** The agent's own models plus those of its server as edited, before it is saved. */
  modelOptions(agent: DetectedAgentView): { value: string; label: string }[] {
    const draft = this.localDrafts()[agent.id];
    const models = draft === undefined
      ? agent.models
      : withLocalModels(agent.id, agent.models.filter((m) => !m.id.startsWith(LOCAL_MODEL_PREFIX)), draft ?? undefined);
    return models.map((m) => ({ value: m.id, label: m.label }));
  }

  /** Other agents with a tested server, to copy from. */
  copySources(agentId: string): LocalServerSource[] {
    return Object.entries(this.localDrafts()).flatMap(([id, server]) =>
      id !== agentId && server?.models.length
        ? [{ id, name: this.agents().find((a) => a.id === id)?.name ?? id, server }]
        : [],
    );
  }

  setLocalDraft(agentId: string, draft: LocalServerDraft | null): void {
    this.localDrafts.update((all) => ({ ...all, [agentId]: draft }));
    if (!draft && this.agentForm().model.startsWith(LOCAL_MODEL_PREFIX)) this.updateAgentForm('model', 'default');
  }

  setGuards(patch: GuardsPatch): void {
    this.guards.update((current) => patchGuards(current, patch));
  }

  setCheckpoint(patch: CheckpointPatch): void {
    this.checkpoint.update((current) => patchCheckpoint(current, patch));
  }

  setCrossAgent(patch: CrossAgentPatch): void {
    this.crossAgent.update((current) => patchCrossAgent(current, patch));
  }

  setAutoContinue(agentId: string, enabled: boolean): void {
    this.autoContinueSessions.update((m) => ({ ...m, [agentId]: enabled }));
  }

  isSecret(key: string): boolean {
    return /API_KEY|TOKEN|SECRET/i.test(key);
  }

  isEditingSecret(key: string): boolean {
    return this.secretEditKeys().has(key);
  }

  startEditSecret(key: string): void {
    const next = new Set(this.secretEditKeys());
    next.add(key);
    this.secretEditKeys.set(next);
    // Clear the current value so the user types a new one from scratch.
    this.agentForm.update((f) => ({ ...f, env: { ...f.env, [key]: '' } }));
  }

  onEnvChange(key: string, value: string) {
    this.agentForm.update((f) => ({ ...f, env: { ...f.env, [key]: value } }));
  }

  async testAgent() {
    this.testing.set(true);
    this.testResult.set(null);
    try {
      const result = await this.api.testAgent(this.selectedAgentId());
      this.testResult.set(result);
    } finally {
      this.testing.set(false);
    }
  }
}
