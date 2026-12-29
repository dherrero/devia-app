import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { minimalBlocks, type WorkerRoles, type WorkerRolesView } from '../../../../../../../shared/domain/worker-context';
import type { DetectedAgentView, McpServerView } from '../../../../../../types/devia';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { ProjectDrafts } from '../../project-drafts.service';
import { SettingsWorkerRolesSectionComponent } from './settings-worker-roles-section.component';

const agent = (id: string, selectable = true): DetectedAgentView =>
  ({
    id, name: id.toUpperCase(), bin: id, streamFormat: 'plain', models: [], available: true,
    providerType: 'cli', applicability: 'direct', selectable,
  }) as DetectedAgentView;

const AGENTS = [agent('claude'), agent('pi'), agent('codex'), agent('ghost', false)];
const server = (id: string, enabled = true) => ({ id, name: id, enabled }) as McpServerView;

const view = (over: Partial<WorkerRolesView> = {}): WorkerRolesView => ({
  agents: {}, context: {}, cliBlockSupport: ['claude', 'pi'], ...over,
});

const api = {
  getWorkerRoles: vi.fn<(p: string) => Promise<WorkerRolesView>>(),
  setWorkerRoles: vi.fn<(p: string, v: WorkerRoles) => Promise<{ ok: boolean }>>(),
  getEffectiveAgent: vi.fn<(i: { projectPath: string }) => Promise<{ agentId: string; source: string }>>(),
  mcpList: vi.fn<(p?: string) => Promise<McpServerView[]>>(),
};

let stored: WorkerRolesView;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const flush = () => new Promise((r) => setTimeout(r));

async function mount(project = 'proj-a') {
  const fixture = TestBed.createComponent(SettingsWorkerRolesSectionComponent);
  fixture.componentRef.setInput('project', project);
  fixture.componentRef.setInput('agents', AGENTS);
  const settle = async () => {
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
  };
  await settle();
  const el = fixture.nativeElement as HTMLElement;
  const role = (r: 'implementer' | 'reviewer') => el.querySelector<HTMLElement>(`[data-role="${r}"]`)!;
  return { fixture, comp: fixture.componentInstance, el, role, settle };
}

const rowOf = (m: Awaited<ReturnType<typeof mount>>, i: 0 | 1) => m.comp.rows()[i]!;
const draft = (project = 'proj-a') => TestBed.inject(ProjectDrafts).roles(project)!;
const dirty = () => TestBed.inject(ProjectDrafts).dirty();
const block = (el: HTMLElement, key: string) => el.querySelector<HTMLInputElement>(`[data-block="${key}"] input`);

describe('SettingsWorkerRolesSectionComponent', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    stored = view();
    api.getWorkerRoles.mockImplementation(async () => stored);
    api.getEffectiveAgent.mockResolvedValue({ agentId: 'claude', source: 'global' });
    api.mcpList.mockResolvedValue([server('github'), server('jira'), server('off', false)]);
    TestBed.configureTestingModule({
      imports: [SettingsWorkerRolesSectionComponent, TranslateModule.forRoot()],
      providers: [ProjectDrafts, { provide: ElectronApiService, useValue: api }],
    });
  });

  it('shows one row per role, on the main agent and level "full" by default', async () => {
    const m = await mount();
    expect(api.getWorkerRoles).toHaveBeenCalledWith('proj-a');
    expect(m.comp.rows().map((r) => [r.role, r.agent, r.level])).toEqual([
      ['implementer', 'main', 'full'],
      ['reviewer', 'main', 'full'],
    ]);
    expect(rowOf(m, 0).agentOptions.map((o) => o.value)).toEqual(['main', 'claude', 'pi', 'codex']);
    expect(m.role('implementer').querySelector('.wr-level-hint')?.textContent).toContain('worker_roles_level_hint_full');
    expect(m.el.querySelector('.wr-blocks')).toBeNull();
  });

  it('keeps a saved agent that is no longer selectable visible', async () => {
    stored = view({ agents: { reviewer: 'ghost' } });
    const m = await mount();
    expect(rowOf(m, 1).agent).toBe('ghost');
    expect(rowOf(m, 1).agentOptions.map((o) => o.value)).toContain('ghost');
  });

  it('keeps an agent choice as a draft, written only by the dialog', async () => {
    stored = view({ agents: { reviewer: 'pi' }, context: { reviewer: { level: 'minimal' } } });
    const m = await mount();
    m.comp.setAgent('implementer', 'codex');
    await m.settle();
    expect(rowOf(m, 0).agent).toBe('codex');
    expect(draft().agents).toEqual({ reviewer: 'pi', implementer: 'codex' });
    expect(dirty()).toBe(true);
    expect(api.setWorkerRoles).not.toHaveBeenCalled();
  });

  it('keeps the draft when the section is shown again', async () => {
    const first = await mount();
    first.comp.setLevel('implementer', 'minimal');
    await first.settle();
    first.fixture.destroy();
    const m = await mount();
    expect(rowOf(m, 0).level).toBe('minimal');
    expect(dirty()).toBe(true);
  });

  it('drafts minimal as a level only and drops the role on full', async () => {
    const m = await mount();
    m.comp.setLevel('reviewer', 'minimal');
    await m.settle();
    expect(draft().context).toEqual({ reviewer: { level: 'minimal' } });
    expect(m.role('reviewer').querySelector('.wr-level-hint')?.textContent).toContain('worker_roles_level_hint_minimal');
    m.comp.setLevel('reviewer', 'full');
    await m.settle();
    expect(draft().context).toEqual({});
  });

  it('starts "custom" from the minimal blocks of the role, with a control per block', async () => {
    const m = await mount();
    m.comp.setLevel('implementer', 'custom');
    await m.settle();
    expect(draft().context.implementer).toEqual({ level: 'custom', blocks: minimalBlocks('implementer') });
    const row = m.role('implementer');
    for (const key of ['method', 'skills', 'subagents', 'skillIndex', 'memory', 'codeGraph', 'mcp-all',
      'mcp-github', 'mcp-jira', 'kanban', 'todo', 'cliOwnContext', 'shortPrompt']) {
      expect(row.querySelector(`[data-block="${key}"]`), key).not.toBeNull();
    }
    expect(row.querySelector('[data-block="mcp-off"]')).toBeNull();
    expect(block(row, 'todo')!.checked).toBe(true);
    expect(block(row, 'memory')!.checked).toBe(false);
  });

  it('never offers to turn kanban reading off', async () => {
    const m = await mount();
    expect(m.comp.kanbanOptions().map((o) => o.value)).toEqual(['read', 'read-comment', 'all']);
  });

  it('drafts each block control', async () => {
    const m = await mount();
    m.comp.setLevel('implementer', 'custom');
    await m.settle();
    block(m.role('implementer'), 'memory')!.click();
    await m.settle();
    m.comp.setSkills('implementer', 'project');
    m.comp.setKanban('implementer', 'all');
    m.comp.setServer('implementer', 'jira', true);
    await m.settle();
    expect(draft().context.implementer!.blocks).toEqual({
      ...minimalBlocks('implementer'), memory: true, skills: 'project', kanban: 'all', mcpServers: ['jira'],
    });
    m.comp.setServer('implementer', 'jira', false);
    await m.settle();
    expect(draft().context.implementer!.blocks!.mcpServers).toEqual([]);
  });

  it('switches between every MCP server and a one-by-one choice', async () => {
    const m = await mount();
    m.comp.setLevel('reviewer', 'custom');
    m.comp.setAllServers('reviewer', true);
    await m.settle();
    expect(draft().context.reviewer!.blocks!.mcpServers).toBe('all');
    expect(block(m.role('reviewer'), 'mcp-github')!.disabled).toBe(true);
    m.comp.setAllServers('reviewer', false);
    await m.settle();
    expect(draft().context.reviewer!.blocks!.mcpServers).toEqual(['github', 'jira']);
  });

  it('offers a partial CLI block for claude and pi, saying what each one blocks', async () => {
    stored = view({ agents: { reviewer: 'pi' } });
    const m = await mount();
    m.comp.setLevel('implementer', 'custom');
    m.comp.setLevel('reviewer', 'custom');
    await m.settle();
    const text = (r: 'implementer' | 'reviewer') => m.role(r).querySelector('.wr-cli-note')!.textContent;
    expect(text('implementer')).toContain('worker_roles_cli_partial_claude');
    expect(text('reviewer')).toContain('worker_roles_cli_partial_pi');
    expect(block(m.role('implementer'), 'cliOwnContext')!.disabled).toBe(false);
    expect(block(m.role('implementer'), 'cliOwnContext')!.checked).toBe(true);
  });

  it('disables the CLI block for an agent that cannot do it', async () => {
    api.getEffectiveAgent.mockResolvedValue({ agentId: 'codex', source: 'project' });
    const m = await mount();
    m.comp.setLevel('implementer', 'custom');
    await m.settle();
    expect(api.getEffectiveAgent).toHaveBeenCalledWith({ projectPath: 'proj-a' });
    expect(block(m.role('implementer'), 'cliOwnContext')!.disabled).toBe(true);
    expect(block(m.role('implementer'), 'cliOwnContext')!.checked).toBe(false);
    expect(m.role('implementer').querySelector('.wr-cli-note')!.textContent).toContain('worker_roles_cli_unavailable');
  });

  it('explains the empty state without a project', async () => {
    const m = await mount('');
    expect(api.getWorkerRoles).not.toHaveBeenCalled();
    expect(m.el.querySelector('dv-empty-state')).not.toBeNull();
    expect(m.el.querySelector('[data-role]')).toBeNull();
  });

  it('reloads on project switch and ignores the late answer of the previous one', async () => {
    const slow = deferred<WorkerRolesView>();
    api.getWorkerRoles.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(view({ agents: { implementer: 'pi' } }));
    const m = await mount('proj-a');
    m.fixture.componentRef.setInput('project', 'proj-b');
    await m.settle();
    slow.resolve(view({ agents: { implementer: 'codex' } }));
    await m.settle();
    expect(api.getWorkerRoles).toHaveBeenLastCalledWith('proj-b');
    expect(rowOf(m, 0).agent).toBe('pi');
  });

  it('keeps each draft with its own project across a switch', async () => {
    const m = await mount('proj-a');
    m.comp.setAgent('implementer', 'pi');
    m.fixture.componentRef.setInput('project', 'proj-b');
    await m.settle();
    expect(rowOf(m, 0).agent).toBe('main');
    m.fixture.componentRef.setInput('project', 'proj-a');
    await m.settle();
    expect(rowOf(m, 0).agent).toBe('pi');
  });

  it('shows an error, not the controls, when loading fails', async () => {
    api.getWorkerRoles.mockRejectedValueOnce(new Error('nope'));
    const m = await mount();
    expect(m.el.querySelector('[data-role]')).toBeNull();
    expect(m.comp.error()).toBe('nope');
    expect(m.el.querySelector('dv-alert')).not.toBeNull();
  });
});
