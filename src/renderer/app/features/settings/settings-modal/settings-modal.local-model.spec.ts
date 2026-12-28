import { TestBed } from '@angular/core/testing';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { describe, expect, it, vi } from 'vitest';

import { AgentSwitchHandoffService } from '../../../core/services/agent-switch-handoff.service';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ToastService } from '../../../core/services/toast.service';
import { SettingsModalComponent } from './settings-modal.component';

const server = { baseUrl: 'http://h:1', contextWindow: 8000, models: ['m'] };
const draft = { ...server, token: '' };

async function open(cfg: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const saveConfig = vi.fn<(partial: Record<string, unknown>) => Promise<void>>(async () => { calls.push('config'); });
  const api = {
    getConfig: async () => cfg,
    listAgents: vi.fn(async () => []),
    selectAgent: async () => ({ accepted: true, agentId: 'claude' }),
    setAgentModel: vi.fn(async (input: { agentId: string }) => { calls.push(`model:${input.agentId}`); }),
    setAgentEnv: vi.fn(async (input: { agentId: string }) => { calls.push(`env:${input.agentId}`); }),
    remoteControlRestart: async () => ({ state: 'disabled' }),
  };
  const ref = { close: vi.fn(), closed: { subscribe: () => undefined } };
  TestBed.configureTestingModule({
    imports: [SettingsModalComponent, TranslateModule.forRoot()],
    providers: [
      { provide: ElectronApiService, useValue: api },
      { provide: AppStateService, useValue: { saveConfig, effectiveAgent: () => null, effectiveAgentId: () => '', detectedAgents: Object.assign(() => [], { set: () => undefined }) } },
      { provide: AgentSwitchHandoffService, useValue: { notify: () => undefined } },
      { provide: I18nService, useValue: { currentLanguage: () => 'es', previewLanguage: () => undefined, setLanguage: () => undefined } },
      { provide: ToastService, useValue: {} },
      { provide: Dialog, useValue: {} },
      { provide: DialogRef, useValue: ref },
    ],
  });
  TestBed.overrideComponent(SettingsModalComponent, { set: { template: '', imports: [] } });
  const comp = TestBed.createComponent(SettingsModalComponent).componentInstance;
  await comp.ngOnInit();
  return { comp, saveConfig, api, ref, calls };
}

const edit = (comp: SettingsModalComponent, model: string) => comp.agentForm.update((f) => ({ ...f, model }));

describe('SettingsModalComponent — local model per agent (S-118)', () => {
  it('loads each agent\'s server', async () => {
    const { comp } = await open({ agentLocalServers: { pi: server } });
    expect(comp.localDrafts()).toEqual({ pi: draft, opencode: null, claude: null, codex: null });
    expect(comp.hasChanges()).toBe(false);
  });

  it('keeps the edits of an agent while another one is viewed', async () => {
    const { comp } = await open();
    edit(comp, 'opus');
    await comp.viewAgent('pi');
    expect(comp.agentForm().model).toBe('default');
    expect(comp.hasChanges()).toBe(true);
    await comp.viewAgent('claude');
    expect(comp.agentForm().model).toBe('opus');
    expect(comp.hasChanges()).toBe(true);
  });

  it('merely looking around is not a change', async () => {
    const { comp } = await open();
    await comp.viewAgent('pi');
    await comp.viewAgent('claude');
    expect(comp.hasChanges()).toBe(false);
  });

  it('saves every edited agent, after the servers', async () => {
    const { comp, api, saveConfig, calls } = await open();
    comp.localDrafts.update((d) => ({ ...d, claude: draft }));
    edit(comp, 'local/m');
    await comp.viewAgent('pi');
    edit(comp, 'x');
    await comp.save();
    expect(saveConfig.mock.calls[0]?.[0]).toMatchObject({ agentLocalServers: { claude: server } });
    expect(api.setAgentModel).toHaveBeenCalledWith({ agentId: 'claude', model: 'local/m', reasoning: null });
    expect(api.setAgentModel).toHaveBeenCalledWith({ agentId: 'pi', model: 'x', reasoning: null });
    expect(api.setAgentEnv).toHaveBeenCalledTimes(2);
    expect(calls[0]).toBe('config');
  });

  it('refreshes the model lists once the servers change', async () => {
    const { comp, api } = await open();
    api.listAgents.mockClear();
    comp.localDrafts.update((d) => ({ ...d, pi: draft }));
    await comp.save();
    expect(api.listAgents).toHaveBeenCalledOnce();
  });

  it('leaves the servers out of the config when none changed', async () => {
    const { comp, saveConfig } = await open({ agentLocalServers: { pi: server } });
    await comp.save();
    expect(saveConfig.mock.calls[0]?.[0]).not.toHaveProperty('agentLocalServers');
  });

  it('a removed server is removed from the config', async () => {
    const { comp, saveConfig } = await open({ agentLocalServers: { pi: server, codex: server } });
    comp.localDrafts.update((d) => ({ ...d, pi: null }));
    expect(comp.hasChanges()).toBe(true);
    await comp.save();
    expect(saveConfig.mock.calls[0]?.[0]?.['agentLocalServers']).toEqual({ codex: server });
  });

  it.each([
    ['an untested address', { ...draft, models: [] }, 'modals.local_models.untested'],
    ['a context out of range', { ...draft, contextWindow: 0 }, 'modals.local_models.invalid_context'],
  ])('saves nothing with %s', async (_name, bad, message) => {
    const { comp, saveConfig, api, ref } = await open();
    comp.localDrafts.update((d) => ({ ...d, pi: bad }));
    await comp.save();
    expect(comp.errorBanner()).toBe(message);
    expect(saveConfig).not.toHaveBeenCalled();
    expect(api.setAgentModel).not.toHaveBeenCalled();
    expect(ref.close).not.toHaveBeenCalled();
  });

  it('a rejected agent still counts the servers already stored', async () => {
    const { comp, api, saveConfig } = await open();
    api.selectAgent = async () => ({ accepted: false, agentId: 'claude' });
    comp.localDrafts.update((d) => ({ ...d, pi: draft }));
    await comp.save();
    comp.localDrafts.update((d) => ({ ...d, pi: null }));
    await comp.save();
    expect(saveConfig.mock.calls[1]?.[0]?.['agentLocalServers']).toEqual({});
  });

  it('saves the forms as they were when Save was pressed, whatever is viewed meanwhile', async () => {
    const { comp, api } = await open();
    edit(comp, 'opus');
    api.selectAgent = async () => {
      await comp.viewAgent('pi');
      return { accepted: true, agentId: 'claude' };
    };
    await comp.save();
    expect(api.setAgentModel.mock.calls).toEqual([[{ agentId: 'claude', model: 'opus', reasoning: null }]]);
  });

  it('ignores an address typed and erased again', async () => {
    const { comp, ref } = await open();
    comp.localDrafts.update((d) => ({ ...d, pi: { ...draft, baseUrl: '', models: [] } }));
    await comp.save();
    expect(comp.errorBanner()).toBeNull();
    expect(ref.close).toHaveBeenCalled();
  });
});
