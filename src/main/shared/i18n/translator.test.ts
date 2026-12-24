import { describe, expect, it } from 'vitest';

import { createTranslator } from './translator';

const DOCS: Record<string, Record<string, unknown>> = {
  en: { a: { b: 'Count {{count}} / {{ count }}', only: 'Only English' } },
  es: { a: { b: 'Cuenta {{count}}' } },
  fr: { a: { b: 'Compte {{count}}' } },
};

function make(over: { config?: () => string | undefined; locale?: string; load?: (l: string) => Record<string, unknown> | undefined } = {}) {
  return createTranslator({
    load: over.load ?? ((lang) => DOCS[lang]),
    configLanguage: over.config ?? (() => 'fr'),
    systemLocale: () => over.locale ?? 'en-US',
  });
}

describe('createTranslator', () => {
  it('resolves nested keys and replaces every placeholder', () => {
    expect(make({ config: () => 'en' }).t('a.b', { count: 2 })).toBe('Count 2 / 2');
  });

  it('falls back to English for a key the language lacks', () => {
    expect(make().t('a.only')).toBe('Only English');
  });

  it('falls back to English when the file is missing or unreadable', () => {
    const load = (lang: string) => {
      if (lang === 'fr') throw new Error('corrupt');
      return DOCS[lang];
    };

    expect(make({ load }).t('a.only')).toBe('Only English');
    expect(make({ config: () => 'de' }).t('a.only')).toBe('Only English');
  });

  it('returns the key when nothing has it', () => {
    expect(make().t('no.such')).toBe('no.such');
    expect(make().t('a')).toBe('a');
  });

  it('uses the OS locale when the user chose no language', () => {
    expect(make({ config: () => undefined, locale: 'es-ES' }).language()).toBe('es');
    expect(make({ config: () => undefined, locale: 'eu' }).language()).toBe('en');
    expect(make({ config: () => 'xx', locale: 'fr-FR' }).language()).toBe('fr');
  });

  it('picks up a language change on the next call', () => {
    let lang = 'fr';
    const translator = make({ config: () => lang });
    expect(translator.t('a.b', { count: 1 })).toBe('Compte 1');
    lang = 'es';
    expect(translator.t('a.b', { count: 1 })).toBe('Cuenta 1');
  });
});
