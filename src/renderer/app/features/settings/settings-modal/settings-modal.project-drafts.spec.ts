import { TestBed } from '@angular/core/testing';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { describe, expect, it, vi } from 'vitest';

import { AgentSwitchHandoffService } from '../../../core/services/agent-switch-handoff.service';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ToastService } from '../../../core/services/toast.service';
import { ProjectDrafts, withLevel } from './project-drafts.service';
import { SettingsModalComponent } from './settings-modal.component';

async function open() {
  const setWorkerRoles = vi.fn(async (): Promise<{ ok: boolean; error?: string }> => ({ ok: true }));
  const api = {
    getConfig: async () => ({}),
    listAgents: async () => [],
    selectAgent: async () => ({ accepted: true, agentId: 'claude' }),
    remoteControlRestart: async () => ({ state: 'disabled' }),
    setAgentModel: async () => undefined,
    setAgentEnv: async () => undefined,
    getWorkerRoles: async () => ({ agents: {}, context: {}, cliBlockSupport: [] }),
    setWorkerRoles,
  };
  const ref = { close: vi.fn(), closed: { subscribe: () => undefined } };
  TestBed.configureTestingModule({
    imports: [SettingsModalComponent, TranslateModule.forRoot()],
    providers: [
      { provide: ElectronApiService, useValue: api },
      { provide: AppStateService, useValue: { saveConfig: async () => undefined, effectiveAgent: () => null, effectiveAgentId: () => '', detectedAgents: Object.assign(() => [], { set: () => undefined }) } },
      { provide: AgentSwitchHandoffService, useValue: { notify: () => undefined } },
      { provide: I18nService, useValue: { currentLanguage: () => 'es', previewLanguage: () => undefined, setLanguage: () => undefined } },
      { provide: ToastService, useValue: {} },
      { provide: Dialog, useValue: {} },
      { provide: DialogRef, useValue: ref },
    ],
  });
  TestBed.overrideComponent(SettingsModalComponent, { set: { template: '', imports: [] } });
  const fixture = TestBed.createComponent(SettingsModalComponent);
  const comp = fixture.componentInstance;
  await comp.ngOnInit();
  const drafts = fixture.debugElement.injector.get(ProjectDrafts);
  drafts.loadRoles('proj', { agents: {}, context: {} });
  return { comp, drafts, ref, setWorkerRoles };
}

describe('SettingsModalComponent — project drafts', () => {
  it('enables Save on a worker role edit and writes it only on Save', async () => {
    const { comp, drafts, ref, setWorkerRoles } = await open();
    expect(comp.hasChanges()).toBe(false);

    drafts.editRoles('proj', withLevel('implementer', 'minimal'));
    expect(comp.hasChanges()).toBe(true);
    expect(setWorkerRoles).not.toHaveBeenCalled();

    await comp.save();
    expect(setWorkerRoles).toHaveBeenCalledTimes(1);
    expect(ref.close).toHaveBeenCalledWith(true);
  });

  it('stays open with the reason when the save fails', async () => {
    const { comp, drafts, ref, setWorkerRoles } = await open();
    setWorkerRoles.mockResolvedValue({ ok: false, error: 'INVALID_CONTEXT' });
    drafts.editRoles('proj', withLevel('implementer', 'minimal'));

    await comp.save();

    expect(ref.close).not.toHaveBeenCalled();
    expect(comp.errorBanner()).toContain('worker_roles_error');
    expect(comp.errorBanner()).toContain('INVALID_CONTEXT');
    expect(comp.hasChanges()).toBe(true);
  });
});
