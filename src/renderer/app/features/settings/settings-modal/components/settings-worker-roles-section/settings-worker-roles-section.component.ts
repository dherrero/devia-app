import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked, type WritableSignal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AlertComponent, ButtonToggleGroupComponent, CheckboxComponent, EmptyStateComponent, SelectComponent,
  type SelectOption,
} from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import { MAIN_AGENT, WORKER_ROLES, type WorkerRole } from '../../../../../../../shared/domain/cross-agent';
import { minimalBlocks } from '../../../../../../../shared/domain/worker-context';
import type { DetectedAgentView, McpServerView } from '../../../../../../types/devia';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { ProjectDrafts, withAgent, withBlocks, withLevel, type RolesChange } from '../../project-drafts.service';

interface Session {
  project: string;
  ready: WritableSignal<boolean>;
  error: WritableSignal<string | null>;
  cliBlockSupport: string[];
  mainAgent: string;
  servers: McpServerView[];
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Settings › Execution › Cross-agent › Worker roles. Per project; edits are a
 * draft that the dialog's Save button writes.
 */
@Component({
  selector: 'ds-settings-worker-roles-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AlertComponent, ButtonToggleGroupComponent, CheckboxComponent, EmptyStateComponent, FormsModule, SelectComponent,
    TranslateModule,
  ],
  templateUrl: './settings-worker-roles-section.component.html',
  styleUrl: './settings-worker-roles-section.component.scss',
})
export class SettingsWorkerRolesSectionComponent {
  readonly project = input('');
  readonly agents = input<DetectedAgentView[]>([]);

  private readonly api = inject(ElectronApiService);
  private readonly translate = inject(TranslateService);
  private readonly i18n = inject(I18nService);
  private readonly drafts = inject(ProjectDrafts);

  private readonly session = signal<Session | null>(null);

  readonly beforeSkills = ['method'] as const;
  readonly afterSkills = ['subagents', 'skillIndex', 'memory', 'codeGraph'] as const;
  readonly lastFlags = ['todo', 'shortPrompt'] as const;

  readonly error = computed(() => this.session()?.error() ?? null);

  private readonly value = computed(() => {
    const session = this.session();
    return session?.ready() ? this.drafts.roles(session.project) : null;
  });

  readonly skillOptions = computed(() => this.options(['none', 'project', 'all'], 'skills'));
  readonly kanbanOptions = computed(() => this.options(['read', 'read-comment', 'all'], 'kanban'));
  readonly levelItems = computed(() =>
    this.options(['full', 'minimal', 'custom'], 'level').map((o) => ({ id: o.value, label: o.label })));

  readonly rows = computed(() => {
    const value = this.value();
    const session = this.session();
    if (!value || !session) return [];
    this.i18n.currentLanguage();
    const main = this.agents().find((a) => a.id === session.mainAgent)?.name ?? session.mainAgent;
    return WORKER_ROLES.map((role) => {
      const agent = value.agents[role] ?? MAIN_AGENT;
      const effective = agent === MAIN_AGENT ? session.mainAgent : agent;
      const blocks = value.context[role]?.blocks ?? minimalBlocks(role);
      const cliSupported = session.cliBlockSupport.includes(effective);
      const listed = this.agents().filter((a) => a.selectable || a.id === agent);
      const agentOptions: SelectOption[] = [
        { value: MAIN_AGENT, label: this.translate.instant('modals.settings.worker_roles_main_agent', { name: main }) },
        ...listed.map((a) => ({ value: a.id, label: a.name })),
      ];
      if (agent !== MAIN_AGENT && !listed.some((a) => a.id === agent)) agentOptions.push({ value: agent, label: agent });
      const partial = effective === 'claude' || effective === 'pi' ? `partial_${effective}` : 'partial';
      return {
        role,
        agent,
        agentOptions,
        level: value.context[role]?.level ?? 'full',
        blocks,
        servers: session.servers.map((s) => ({
          id: s.id,
          name: s.name,
          checked: blocks.mcpServers === 'all' || blocks.mcpServers.includes(s.id),
        })),
        cliSupported,
        cliNote: cliSupported ? partial : 'unavailable',
      };
    });
  });

  constructor() {
    effect(() => {
      const project = this.project();
      untracked(() => void this.load(project));
    });
  }

  setAgent(role: WorkerRole, agentId: string): void {
    this.change(withAgent(role, agentId));
  }

  setLevel(role: WorkerRole, level: string): void {
    this.change(withLevel(role, level));
  }

  setFlag(role: WorkerRole, key: 'method' | 'subagents' | 'skillIndex' | 'memory' | 'codeGraph' | 'todo'
    | 'cliOwnContext' | 'shortPrompt', on: boolean): void {
    this.change(withBlocks(role, () => ({ [key]: on })));
  }

  setSkills(role: WorkerRole, skills: string): void {
    if (skills !== 'none' && skills !== 'project' && skills !== 'all') return;
    this.change(withBlocks(role, () => ({ skills })));
  }

  setKanban(role: WorkerRole, kanban: string): void {
    if (kanban !== 'read' && kanban !== 'read-comment' && kanban !== 'all') return;
    this.change(withBlocks(role, () => ({ kanban })));
  }

  setAllServers(role: WorkerRole, all: boolean): void {
    const ids = this.serverIds();
    this.change(withBlocks(role, () => ({ mcpServers: all ? 'all' : ids })));
  }

  setServer(role: WorkerRole, id: string, allowed: boolean): void {
    const ids = this.serverIds();
    this.change(withBlocks(role, ({ mcpServers }) => {
      const others = (mcpServers === 'all' ? ids : mcpServers).filter((other) => other !== id);
      return { mcpServers: allowed ? [...others, id] : others };
    }));
  }

  private serverIds(): string[] {
    return this.session()?.servers.map((s) => s.id) ?? [];
  }

  private options(values: string[], group: string): SelectOption[] {
    this.i18n.currentLanguage();
    return values.map((value) => ({
      value,
      label: this.translate.instant(`modals.settings.worker_roles_${group}_${value.replace('-', '_')}`),
    }));
  }

  private async load(project: string): Promise<void> {
    if (!project) {
      this.session.set(null);
      return;
    }
    const session: Session = {
      project,
      ready: signal(false),
      error: signal(null),
      cliBlockSupport: [],
      mainAgent: '',
      servers: [],
    };
    this.session.set(session);
    try {
      const [{ agents, context, cliBlockSupport }, main, servers] = await Promise.all([
        this.api.getWorkerRoles(project),
        this.api.getEffectiveAgent({ projectPath: project }),
        this.api.mcpList(project),
      ]);
      session.cliBlockSupport = cliBlockSupport;
      session.mainAgent = main.agentId;
      session.servers = [...new Map(servers.filter((s) => s.enabled).map((s) => [s.id, s])).values()];
      this.drafts.loadRoles(project, { agents, context });
      session.ready.set(true);
    } catch (error) {
      session.error.set(message(error));
    }
  }

  private change(change: RolesChange): void {
    const session = this.session();
    if (session?.ready()) this.drafts.editRoles(session.project, change);
  }
}
