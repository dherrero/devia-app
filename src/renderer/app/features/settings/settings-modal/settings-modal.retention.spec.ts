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

async function open(cfg: Record<string, unknown>, selectAgent: Record<string, unknown> = { accepted: false, agentId: 'claude' }) {
  const saveConfig = vi.fn<(partial: Record<string, unknown>) => Promise<void>>(async () => undefined);
  const api = {
    getConfig: async () => cfg,
    listAgents: async () => [],
    selectAgent: async () => selectAgent,
    remoteControlRestart: async () => ({ state: 'disabled' }),
  };
  const ref = { close: vi.fn(), closed: { subscribe: () => undefined } };
  TestBed.configureTestingModule({
    imports: [SettingsModalComponent, TranslateModule.forRoot()],
    providers: [
      { provide: ElectronApiService, useValue: api },
      { provide: AppStateService, useValue: { saveConfig, effectiveAgent: () => null, effectiveAgentId: () => '', detectedAgents: Object.assign(() => [], { set: () => undefined }) } },
      { provide: AgentSwitchHandoffService, useValue: {} },
      { provide: I18nService, useValue: { currentLanguage: () => 'es', previewLanguage: () => undefined, setLanguage: () => undefined } },
      { provide: ToastService, useValue: {} },
      { provide: Dialog, useValue: {} },
      { provide: DialogRef, useValue: ref },
    ],
  });
  TestBed.overrideComponent(SettingsModalComponent, { set: { template: '', imports: [] } });
  const comp = TestBed.createComponent(SettingsModalComponent).componentInstance;
  await comp.ngOnInit();
  return { comp, saveConfig, ref };
}

describe('SettingsModalComponent — session retention (S-104)', () => {
  it('shows it enabled at 30 days when the config has nothing', async () => {
    const { comp } = await open({});
    expect(comp.retention()).toEqual({ enabled: true, days: 30 });
    expect(comp.hasChanges()).toBe(false);
  });

  it('marks the form as changed and saves the new setting', async () => {
    const { comp, saveConfig } = await open({ sessionRetention: { enabled: true, days: 30 } });
    comp.retention.set({ enabled: false, days: 45 });
    expect(comp.hasChanges()).toBe(true);
    await comp.save();
    expect(saveConfig.mock.calls[0]?.[0]).toMatchObject({ sessionRetention: { enabled: false, days: 45 } });
  });
});

describe('SettingsModalComponent — a rejected agent (UC-FIX-001)', () => {
  it('keeps the dialog open, shows the reason and goes back to the saved default', async () => {
    const { comp, ref } = await open({ agentId: 'claude' }, { accepted: false, agentId: 'claude', rejectedReason: 'Not implemented yet' });
    comp.defaultAgentId.set('codex');

    await comp.save();

    expect(ref.close).not.toHaveBeenCalled();
    expect(comp.errorBanner()).toBe('Not implemented yet');
    expect(comp.defaultAgentId()).toBe('claude');
  });
});

describe('SettingsModalComponent — Devia co-author signature (S-121)', () => {
  it('is on when the config has nothing', async () => {
    const { comp } = await open({});
    expect(comp.commitCoauthor()).toBe(true);
    expect(comp.hasChanges()).toBe(false);
  });

  it('marks the form as changed and saves it off', async () => {
    const { comp, saveConfig } = await open({});
    comp.commitCoauthor.set(false);
    expect(comp.hasChanges()).toBe(true);
    await comp.save();
    expect(saveConfig.mock.calls[0]?.[0]).toMatchObject({ commitCoauthor: false });
  });
});
