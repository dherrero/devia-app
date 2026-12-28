import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, effect, inject, input, signal, untracked,
  type WritableSignal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AlertComponent, ButtonToggleGroupComponent, CheckboxComponent, EmptyStateComponent, SelectComponent,
  type SelectOption,
} from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

import { MAIN_AGENT, WORKER_ROLES, type WorkerRole } from '../../../../../../../shared/domain/cross-agent';
import { minimalBlocks, type WorkerContextBlocks, type WorkerRoles } from '../../../../../../../shared/domain/worker-context';
import type { DetectedAgentView, McpServerView } from '../../../../../../types/devia';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';

/** Edits one role or field and must be idempotent: it is replayed over whatever is stored now. */
type Change = (value: WorkerRoles) => WorkerRoles;

interface Session {
  project: string;
  confirmed: WritableSignal<WorkerRoles | null>;
  pending: WritableSignal<Change[]>;
  error: WritableSignal<string | null>;
  cliBlockSupport: string[];
  mainAgent: string;
  servers: McpServerView[];
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function withBlocks(role: WorkerRole, edit: (blocks: WorkerContextBlocks) => Partial<WorkerContextBlocks>): Change {
  return (value) => {
    const blocks = value.context[role]?.blocks ?? minimalBlocks(role);
    return {
      ...value,
      context: { ...value.context, [role]: { level: 'custom', blocks: { ...blocks, ...edit(blocks) } } },
    };
  };
}

/**
 * Settings › Execution › Cross-agent › Worker roles. Per project and applied on
 * the spot. The bridge takes the whole map and others write it too (assign card,
 * Telegram), so each queued save re-reads it and applies only its own change.
 * A failed one only undoes its own.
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
  private readonly cdr = inject(ChangeDetectorRef);

  private readonly session = signal<Session | null>(null);
  private readonly saving = new Map<string, Promise<void>>();

  readonly beforeSkills = ['method'] as const;
  readonly afterSkills = ['subagents', 'skillIndex', 'memory', 'codeGraph'] as const;
  readonly lastFlags = ['todo', 'shortPrompt'] as const;

  readonly error = computed(() => this.session()?.error() ?? null);

  private readonly value = computed(() => {
    const session = this.session();
    const confirmed = session?.confirmed();
    if (!session || !confirmed) return null;
    return session.pending().reduce((value, change) => change(value), confirmed);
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
    this.change((value) => ({ ...value, agents: { ...value.agents, [role]: agentId } }));
  }

  setLevel(role: WorkerRole, level: string): void {
    if (level === 'custom') {
      this.change(withBlocks(role, () => ({})));
      return;
    }
    this.change((value) => {
      const context = { ...value.context };
      if (level === 'minimal') context[role] = { level };
      else delete context[role];
      return { ...value, context };
    });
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
      confirmed: signal(null),
      pending: signal([]),
      error: signal(null),
      cliBlockSupport: [],
      mainAgent: '',
      servers: [],
    };
    this.session.set(session);
    try {
      await this.saving.get(project);
      const [{ agents, context, cliBlockSupport }, main, servers] = await Promise.all([
        this.api.getWorkerRoles(project),
        this.api.getEffectiveAgent({ projectPath: project }),
        this.api.mcpList(project),
      ]);
      session.cliBlockSupport = cliBlockSupport;
      session.mainAgent = main.agentId;
      session.servers = [...new Map(servers.filter((s) => s.enabled).map((s) => [s.id, s])).values()];
      session.confirmed.set({ agents, context });
    } catch (error) {
      session.error.set(message(error));
    }
  }

  private change(change: Change): void {
    const session = this.session();
    if (!session?.confirmed()) return;
    session.pending.update((all) => [...all, change]);
    // Bind the new value now: a rejection can only be painted back over a value the view holds.
    this.cdr.detectChanges();
    const previous = this.saving.get(session.project) ?? Promise.resolve();
    this.saving.set(session.project, previous.then(() => this.save(session, change)));
  }

  private async save(session: Session, change: Change): Promise<void> {
    try {
      const { agents, context } = await this.api.getWorkerRoles(session.project);
      const stored = { agents, context };
      session.confirmed.set(stored);
      const value = change(stored);
      const result = await this.api.setWorkerRoles(session.project, value);
      if (result.ok) session.confirmed.set(value);
      session.error.set(result.ok ? null : result.error ?? '');
    } catch (error) {
      session.error.set(message(error));
    }
    session.pending.update((all) => all.filter((other) => other !== change));
  }
}
