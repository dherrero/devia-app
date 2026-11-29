/** T-697 — the Settings dialog previews a language without persisting it. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { I18nService, applyDocumentLanguage } from './i18n.service';
import { isRtlLanguage, textDirection } from './supported-languages';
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

describe('I18nService fallback language (T-698)', () => {
  it('a key missing in the active language falls back to English, not to the OS language', async () => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot({ defaultLanguage: 'es' })],
      providers: [{ provide: AppStateService, useValue: { config: signal({ language: 'de' }), saveConfig: vi.fn() } }],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', { only_es: 'solo en español', shared: 'compartido' });
    translate.setTranslation('en', { only_en: 'only in English', shared: 'shared' });
    translate.setTranslation('de', { shared: 'geteilt' });
    TestBed.inject(I18nService);
    TestBed.flushEffects();
    await new Promise((r) => setTimeout(r, 0));

    expect(translate.currentLang).toBe('de');
    expect(translate.instant('shared')).toBe('geteilt');
    expect(translate.instant('only_en')).toBe('only in English'); // English, never the OS language
    expect(translate.instant('only_es')).toBe('only_es'); // not rescued by Spanish
  });
});

describe('text direction (T-699)', () => {
  it('only Arabic is right-to-left among the shipped languages', () => {
    expect(isRtlLanguage('ar')).toBe(true);
    expect(isRtlLanguage('ar-SA')).toBe(true);
    for (const l of ['es', 'en', 'ca', 'fr', 'de', 'it', 'pt', 'ru', 'zh', 'hi']) expect(isRtlLanguage(l)).toBe(false);
    expect(textDirection('ar')).toBe('rtl');
    expect(textDirection(undefined)).toBe('ltr');
  });

  it('applyDocumentLanguage sets lang and dir on the root element', () => {
    const root = document.createElement('html');
    applyDocumentLanguage('ar', root);
    expect(root.getAttribute('lang')).toBe('ar');
    expect(root.getAttribute('dir')).toBe('rtl');
    applyDocumentLanguage('de', root);
    expect(root.getAttribute('lang')).toBe('de');
    expect(root.getAttribute('dir')).toBe('ltr');
  });

  it('switching the UI language flips <html dir> live, and back (Settings preview + Cancel)', async () => {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [{ provide: AppStateService, useValue: { config: signal({ language: 'es' }), saveConfig: vi.fn() } }],
    });
    const translate = TestBed.inject(TranslateService);
    const service = TestBed.inject(I18nService);
    translate.setTranslation('es', { a: 'a' });
    translate.setTranslation('ar', { a: 'ب' });
    translate.use('es');
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');

    service.previewLanguage('ar');
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.getAttribute('dir')).toBe('rtl');
    expect(document.documentElement.getAttribute('lang')).toBe('ar');

    service.previewLanguage('es');
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.getAttribute('dir')).toBe('ltr');
  });
});
