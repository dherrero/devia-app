import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { SettingsWorkspaceSectionComponent } from './settings-workspace-section.component';

function mount() {
  const fixture = TestBed.createComponent(SettingsWorkspaceSectionComponent);
  fixture.componentRef.setInput('workspaceForm', { workspaceRoot: '/ws', ignoreFolders: '' });
  fixture.componentRef.setInput('language', 'es');
  fixture.componentRef.setInput('retention', { enabled: true, days: 30 });
  fixture.detectChanges();
  return { fixture, comp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}

describe('SettingsWorkspaceSectionComponent — session retention (S-104)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SettingsWorkspaceSectionComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: {} },
        { provide: I18nService, useValue: {} },
      ],
    });
  });

  it('toggles the cleanup and hides the days when off', () => {
    const { fixture, comp, el } = mount();
    expect(el.querySelector('.retention-days')).not.toBeNull();
    comp.setRetentionEnabled(false);
    fixture.detectChanges();
    expect(comp.retention()).toEqual({ enabled: false, days: 30 });
    expect(el.querySelector('.retention-days')).toBeNull();
  });

  it.each([['7', 7], ['0', 1], ['-4', 1], ['9999', 3650], ['2.6', 3]])('reads %s as %i days', (raw, days) => {
    const { comp } = mount();
    comp.setRetentionDays(raw);
    expect(comp.retention().days).toBe(days);
  });

  it('goes back to the previous value when the field is emptied', () => {
    const { comp } = mount();
    comp.beginDaysEdit();
    // Erasing "30" one key at a time passes through "3".
    comp.setRetentionDays('3');
    comp.setRetentionDays('');
    expect(comp.retention().days).toBe(30);
  });
});
