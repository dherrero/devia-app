import { DEFAULT_LANGUAGE, isSupportedLanguage, resolveLanguage } from '../../../shared/domain/language';

export type TranslateParams = Record<string, string | number>;
export type Translate = (key: string, params?: TranslateParams) => string;

/** Main-process counterpart of the renderer's `translate` pipe: same JSON files, same keys. */
export interface Translator {
  language(): string;
  t: Translate;
}

export interface TranslatorDeps {
  load(lang: string): Record<string, unknown> | undefined;
  configLanguage(): string | undefined;
  systemLocale(): string;
}

export function createTranslator(deps: TranslatorDeps): Translator {
  const docs = new Map<string, Record<string, unknown>>();

  const doc = (lang: string): Record<string, unknown> | undefined => {
    const cached = docs.get(lang);
    if (cached) return cached;
    try {
      const loaded = deps.load(lang);
      if (loaded) docs.set(lang, loaded);
      return loaded;
    } catch (err: unknown) {
      console.warn(`[devia:i18n] cannot read ${lang}.json:`, err instanceof Error ? err.message : String(err));
      return undefined;
    }
  };

  const lookup = (lang: string, key: string): string | undefined => {
    let node: unknown = doc(lang);
    for (const part of key.split('.')) {
      if (!node || typeof node !== 'object') return undefined;
      node = (node as Record<string, unknown>)[part];
    }
    return typeof node === 'string' ? node : undefined;
  };

  const language = (): string => {
    const chosen = deps.configLanguage();
    return chosen && isSupportedLanguage(chosen) ? chosen : resolveLanguage(deps.systemLocale());
  };

  return {
    language,
    t: (key, params) => {
      const text = lookup(language(), key) ?? lookup(DEFAULT_LANGUAGE, key) ?? key;
      if (!params) return text;
      return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, name: string) =>
        name in params ? String(params[name]) : whole,
      );
    },
  };
}
