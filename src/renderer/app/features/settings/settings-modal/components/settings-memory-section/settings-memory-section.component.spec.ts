import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DialogService } from '@devia/ui';

import { AppStateService } from '../../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { SettingsMemorySectionComponent } from './settings-memory-section.component';

describe('SettingsMemorySectionComponent - no approval gate (S-95)', () => {
  let fixture: ComponentFixture<SettingsMemorySectionComponent>;

  beforeEach(async () => {
    const api = {
      getConfig: vi.fn().mockResolvedValue({ memory: {} }),
      detectEngram: vi.fn().mockResolvedValue({ present: false }),
      listMemory: vi.fn().mockResolvedValue([]),
      listMemorySessions: vi.fn().mockResolvedValue([
        { id: 'ses-1', project: 'p', directory: '/p', startedAt: 1, summary: 'what happened' },
      ]),
      searchMemory: vi.fn().mockResolvedValue([]),
    };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: api },
        { provide: AppStateService, useValue: { selectedProject: signal('team/proj') } },
        { provide: DialogService, useValue: {} },
        { provide: I18nService, useValue: { currentLanguage: signal('en') } },
      ],
    });
    fixture = TestBed.createComponent(SettingsMemorySectionComponent);
    fixture.componentRef.setInput('memoryEnabled', true);
    fixture.detectChanges();
    await fixture.whenStable();
    // loadMemoryItems awaits the list, then the sessions: let both settle.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    fixture.detectChanges();
  });

  it('shows no approval switch and no pending list, even with the memory on', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.mem-approval-switch')).toBeNull();
    expect(el.querySelector('dv-toggle')).toBeNull();
    expect(el.querySelector('.mem-pending')).toBeNull();
  });

  it('lists a session summary as plain history, with no review buttons', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('what happened');
    expect(el.querySelector('.mem-session-flag')).toBeNull();
  });
});
