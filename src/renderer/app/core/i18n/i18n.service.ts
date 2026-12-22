import { inject, Injectable, computed, effect } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { take } from 'rxjs';
import { AppStateService } from '../services/app-state.service';
import {
  detectSystemLanguage,
  isSupportedLanguage,
  resolveLanguage,
  textDirection,
} from './supported-languages';

/**
 * Single source of truth for the UI language.
 *
 * Precedence (highest first):
 *   1. Explicit user choice persisted in `cfg.language`
 *   2. OS / browser locale (`navigator.language`)
 *   3. {@link DEFAULT_LANGUAGE}
 *
 * Persistence is one-way: as soon as the user picks something from the
 * Settings dropdown we write `language` to `devia-app.config.json`, and
 * from that point on detection is bypassed — user intent always wins.
 */
/** Sets `lang` and `dir` on the document element. */
export function applyDocumentLanguage(lang: string, root: HTMLElement | undefined = typeof document !== 'undefined' ? document.documentElement : undefined): void {
  if (!root) return;
  root.setAttribute('lang', lang);
  root.setAttribute('dir', textDirection(lang));
}

/** Complete reference language: where a missing key is looked up. */
export const FALLBACK_LANGUAGE = 'en';

@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly translate = inject(TranslateService);
  private readonly state = inject(AppStateService);

  /** What language the UI is currently showing. Reads the persisted
   *  preference if any, otherwise falls back to OS detection. Exposed as a
   *  signal so the Settings dropdown can bind to it without manual sync. */
  readonly currentLanguage = computed<string>(() => {
    const cfg = this.state.config();
    const persisted = cfg?.language;
    if (persisted && isSupportedLanguage(persisted)) return persisted;
    return detectSystemLanguage();
  });

  constructor() {
    // T-698: ngx-translate falls back to the DEFAULT language for a key the active one lacks. The
    // bootstrap default is the OS language (for a clean first paint), so a German user on a Spanish
    // OS saw Spanish wherever German had a hole. Once the first language is in place the fallback
    // becomes English — the one language that is always complete — whatever the OS says.
    // T-699: <html lang dir> follows the UI language so the whole layout mirrors for Arabic.
    // Listening to the language change (not to the persisted preference) also covers the live
    // preview in Settings and its revert on Cancel.
    this.translate.onLangChange.subscribe((e) => applyDocumentLanguage(e.lang));
    this.translate.onLangChange.pipe(take(1)).subscribe(() => this.translate.setDefaultLang(FALLBACK_LANGUAGE));
    effect(() => {
      const lang = this.currentLanguage();
      if (this.translate.currentLang !== lang) {
        this.translate.use(lang);
      }
    });
  }

  /** Persist the user's explicit choice and apply it immediately. Any
   *  value not in the supported list is normalised down to a known code so
   *  a stale config can't strand the UI on a missing translation file. */
  setLanguage(lang: string) {
    const resolved = resolveLanguage(lang);
    this.translate.use(resolved);
    this.state.saveConfig({ language: resolved });
  }

  /**
   * Show `lang` in the UI WITHOUT persisting it (the Settings dialog previews the language like
   * it previews the theme; Save then calls `setLanguage`, closing without Save calls this again
   * with the language the dialog opened on) — T-697.
   */
  previewLanguage(lang: string) {
    const resolved = resolveLanguage(lang);
    if (this.translate.currentLang !== resolved) this.translate.use(resolved);
  }

  getCurrentLanguage(): string {
    return this.currentLanguage();
  }
}
