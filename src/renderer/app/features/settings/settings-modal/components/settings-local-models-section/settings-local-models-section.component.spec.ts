import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProbeResult } from '../../../../../../../shared/domain/local-model';
import { AppStateService } from '../../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { SettingsLocalModelsSectionComponent } from './settings-local-models-section.component';

const testLocalModels = vi.fn<(i: { baseUrl: string; token?: string }) => Promise<ProbeResult>>();
const saveConfig = vi.fn(async (_partial: object) => undefined);
const config = signal<{ localModelServer?: object } | null>({});

function mount() {
  const fixture = TestBed.createComponent(SettingsLocalModelsSectionComponent);
  fixture.detectChanges();
  return { fixture, comp: fixture.componentInstance };
}

describe('SettingsLocalModelsSectionComponent (S-117)', () => {
  beforeEach(() => {
    testLocalModels.mockReset().mockResolvedValue({ ok: true, models: ['qwen'] });
    saveConfig.mockClear();
    config.set({});
    TestBed.configureTestingModule({
      imports: [SettingsLocalModelsSectionComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: { testLocalModels } },
        { provide: AppStateService, useValue: { config, saveConfig } },
      ],
    });
  });

  it('starts with the default context and cannot save before a successful test', () => {
    const { comp } = mount();
    expect(comp.context()).toBe(32768);
    expect(comp.canSave()).toBe(false);
  });

  it('tests, lists the models and saves them, telling the parent', async () => {
    const { comp } = mount();
    const changed = vi.fn();
    comp.changed.subscribe(changed);
    comp.setUrl('http://localhost:1234');
    comp.token.set(' tok ');
    await comp.test();
    expect(testLocalModels).toHaveBeenCalledWith({ baseUrl: 'http://localhost:1234', token: 'tok' });
    expect(comp.models()).toEqual(['qwen']);
    await comp.save();
    expect(saveConfig).toHaveBeenCalledWith({
      localModelServer: { baseUrl: 'http://localhost:1234', token: 'tok', contextWindow: 32768, models: ['qwen'] },
    });
    expect(changed).toHaveBeenCalled();
  });

  it('shows why a test failed and stays unsaveable; editing the URL discards a result', async () => {
    const { comp } = mount();
    comp.setUrl('http://h');
    testLocalModels.mockResolvedValue({ ok: false, reason: 'unreachable' });
    await comp.test();
    expect(comp.failure()).toBe('unreachable');
    expect(comp.canSave()).toBe(false);
    testLocalModels.mockResolvedValue({ ok: true, models: ['a'] });
    await comp.test();
    expect(comp.canSave()).toBe(true);
    comp.setUrl('http://other');
    expect(comp.canSave()).toBe(false);
  });

  it('loads the stored server and removes it', async () => {
    config.set({ localModelServer: { baseUrl: 'http://h', contextWindow: 8000, models: ['m'] } });
    const { comp } = mount();
    expect(comp.url()).toBe('http://h');
    expect(comp.context()).toBe(8000);
    expect(comp.saved()).toBe(true);
    await comp.remove();
    expect(saveConfig).toHaveBeenCalledWith({ localModelServer: null });
    expect(comp.url()).toBe('');
  });
});
