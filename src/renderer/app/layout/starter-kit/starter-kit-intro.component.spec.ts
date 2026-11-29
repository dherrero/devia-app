/** T-666 — the method card must not be drawn under the mandatory workspace modal. */
import { describe, it, expect, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { StarterKitIntroComponent } from './starter-kit-intro.component';
import { AppStateService } from '../../core/services/app-state.service';
import { ElectronApiService } from '../../core/services/electron-api.service';

describe('StarterKitIntroComponent (T-666)', () => {
  const kit = { id: 'devia-method', materialized: true, introSeen: false, enabled: true };

  async function mount(hasWorkspace: boolean) {
    const config = signal({ hasWorkspace });
    TestBed.configureTestingModule({
      imports: [StarterKitIntroComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: { appReady: signal(true), config } },
        { provide: ElectronApiService, useValue: { starterKitStatus: vi.fn().mockResolvedValue(kit), setStarterKit: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(StarterKitIntroComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, config };
  }

  it('is hidden while no workspace is configured (the mandatory modal is open)', async () => {
    const { fixture } = await mount(false);
    expect((fixture.nativeElement as HTMLElement).querySelector('.ds-kit-intro')).toBeNull();
  });

  it('shows once the workspace is configured', async () => {
    const { fixture, config } = await mount(false);
    config.set({ hasWorkspace: true });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.ds-kit-intro')).not.toBeNull();
  });
});
