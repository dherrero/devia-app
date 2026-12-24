/**
 * Catalogue of UI languages shipped with the app, plus OS-locale detection.
 *
 * Each entry maps to a `renderer/assets/i18n/<code>.json` file that
 * `ngx-translate` loads on demand via `TranslateHttpLoader`. The list is
 * the single source of truth for the Settings dropdown (rendered with the
 * native label so a Chinese user sees "简体中文" instead of "Chinese").
 *
 * `detectSystemLanguage()` is called twice: once at bootstrap so the
 * `TranslateModule.defaultLanguage` matches the OS before any UI paints,
 * and again from `I18nService` when the user's config has no explicit
 * `language` field (fresh install, never opened Settings).
 *
 * User intent always wins: once the user picks a language in Settings,
 * `language` is persisted in `devia-app.config.json` and detection is
 * skipped on subsequent launches.
 */
import { DEFAULT_LANGUAGE, resolveLanguage } from '../../../../shared/domain/language';

export {
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  isSupportedLanguage,
  resolveLanguage,
  type SupportedLanguage,
} from '../../../../shared/domain/language';

/** Languages written right to left. The document direction follows the UI language (T-699). */
const RTL_LANGUAGES: ReadonlySet<string> = new Set(['ar']);

export function isRtlLanguage(code: string | null | undefined): boolean {
  return !!code && RTL_LANGUAGES.has(code.toLowerCase().split(/[-_]/)[0] ?? '');
}

export function textDirection(code: string | null | undefined): 'rtl' | 'ltr' {
  return isRtlLanguage(code) ? 'rtl' : 'ltr';
}

/** Resolve the OS / browser locale to a supported language code. In
 *  Electron, `navigator.language` mirrors `app.getLocale()` which mirrors
 *  the OS, so this single call covers every platform without needing IPC. */
export function detectSystemLanguage(): string {
  try {
    const navTag =
      typeof navigator !== 'undefined' ? navigator.language : undefined;
    return resolveLanguage(navTag);
  } catch {
    return DEFAULT_LANGUAGE;
  }
}
