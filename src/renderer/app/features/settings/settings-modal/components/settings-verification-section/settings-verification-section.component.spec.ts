import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectVerification } from '../../../../../../../shared/domain/verification';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { SettingsVerificationSectionComponent } from './settings-verification-section.component';

const stored: ProjectVerification = {
  mode: 'warn',
  commands: [{ id: 'test', label: 'Tests', command: 'npm', args: ['test'] }],
};
const getVerification = vi.fn<(project: string) => Promise<ProjectVerification | null>>(async () => stored);
const setVerification = vi.fn<(project: string, value: ProjectVerification | null) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));

async function mount() {
  const fixture = TestBed.createComponent(SettingsVerificationSectionComponent);
  fixture.componentRef.setInput('project', 'proj-a');
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, comp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}

describe('SettingsVerificationSectionComponent (S-68)', () => {
  beforeEach(() => {
    getVerification.mockClear();
    setVerification.mockClear();
    TestBed.configureTestingModule({
      imports: [SettingsVerificationSectionComponent, TranslateModule.forRoot()],
      providers: [{ provide: ElectronApiService, useValue: { getVerification, setVerification } }],
    });
  });

  it('loads the stored commands of the project', async () => {
    const { comp } = await mount();
    expect(getVerification).toHaveBeenCalledWith('proj-a');
    expect(comp.rows()).toHaveLength(1);
    expect(comp.rows()[0]?.command).toBe('npm');
  });

  it('adds and removes rows', async () => {
    const { comp } = await mount();
    comp.addRow();
    expect(comp.rows()).toHaveLength(2);
    comp.removeRow(0);
    expect(comp.rows()).toHaveLength(1);
  });

  it('saves the edited configuration through the bridge', async () => {
    const { comp } = await mount();
    comp.setMode('block');
    await comp.save();
    expect(setVerification).toHaveBeenCalledWith('proj-a', { mode: 'block', commands: stored.commands });
    expect(comp.status()).toBe('saved');
  });

  it('clearing every row saves null', async () => {
    const { comp } = await mount();
    comp.removeRow(0);
    await comp.save();
    expect(setVerification).toHaveBeenCalledWith('proj-a', null);
  });

  it('does not call the bridge when a row has no command, and says why', async () => {
    const { comp } = await mount();
    comp.updateRow(0, { command: '' });
    await comp.save();
    expect(setVerification).not.toHaveBeenCalled();
    expect(comp.status()).toBe('command_required');
  });

  it('shows the bridge rejection', async () => {
    setVerification.mockResolvedValueOnce({ ok: false });
    const { comp } = await mount();
    await comp.save();
    expect(comp.status()).toBe('error');
  });
});
