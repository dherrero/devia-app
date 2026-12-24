/** UI languages Devia ships, shared by the renderer and the main process. */

export interface SupportedLanguage {
  /** Language code + JSON filename (without extension). */
  code: string;
  /** Endonym shown in the Settings dropdown. */
  nativeLabel: string;
}

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = [
  { code: 'es', nativeLabel: 'Español' },
  { code: 'en', nativeLabel: 'English' },
  { code: 'ca', nativeLabel: 'Valencià' },
  { code: 'fr', nativeLabel: 'Français' },
  { code: 'de', nativeLabel: 'Deutsch' },
  { code: 'it', nativeLabel: 'Italiano' },
  { code: 'pt', nativeLabel: 'Português' },
  { code: 'ru', nativeLabel: 'Русский' },
  { code: 'zh', nativeLabel: '简体中文' },
  { code: 'hi', nativeLabel: 'हिन्दी' },
  { code: 'ar', nativeLabel: 'العربية' },
];

export const DEFAULT_LANGUAGE = 'en';

const SUPPORTED_CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export function isSupportedLanguage(code: string | null | undefined): boolean {
  return !!code && SUPPORTED_CODES.has(code);
}

/** Closest supported language for a BCP-47 tag: exact, then primary subtag, then the default. */
export function resolveLanguage(tag: string | null | undefined): string {
  if (!tag) return DEFAULT_LANGUAGE;
  const normalized = tag.toLowerCase();
  if (SUPPORTED_CODES.has(normalized)) return normalized;
  const primary = normalized.split(/[-_]/)[0] ?? '';
  return SUPPORTED_CODES.has(primary) ? primary : DEFAULT_LANGUAGE;
}

/** A `translate`-pipe equivalent handed to code that writes user-facing text outside Angular. */
export type Translate = (key: string, params?: Record<string, string | number>) => string;
