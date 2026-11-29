/** T-697 — the Settings dialog previews a language without persisting it. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { I18nService } from './i18n.service';
import { AppStateService } from '../services/app-state.service';

describe('I18nService language preview (T-697)', () => {
  const saveConfig = vi.fn();
  let translate: TranslateService;
  let service: I18nService;

  beforeEach(() => {
    saveConfig.mockReset();
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [{ provide: AppStateService, useValue: { config: signal({ language: 'es' }), saveConfig } }],
    });
    translate = TestBed.inject(TranslateService);
    service = TestBed.inject(I18nService);
    translate.use('es');
  });

  it('previewLanguage switches the UI language but persists nothing', () => {
    service.previewLanguage('de');
    expect(translate.currentLang).toBe('de');
    expect(saveConfig).not.toHaveBeenCalled();
    expect(service.currentLanguage()).toBe('es'); // the persisted preference is untouched
  });

  it('previewing the original language again (cancel) restores the UI without touching config', () => {
    service.previewLanguage('de');
    service.previewLanguage('es');
    expect(translate.currentLang).toBe('es');
    expect(saveConfig).not.toHaveBeenCalled();
  });

  it('setLanguage (Save) is what persists', () => {
    service.setLanguage('de');
    expect(saveConfig).toHaveBeenCalledWith({ language: 'de' });
  });
});
