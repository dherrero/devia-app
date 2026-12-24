import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { createTranslator, type Translator } from './translator';

/** The source JSON files (never a stale build), for tests that assert the text a user reads. */
export function testTranslator(language = 'es'): Translator {
  return createTranslator({
    load: (lang) =>
      JSON.parse(readFileSync(path.join(process.cwd(), 'src', 'renderer', 'assets', 'i18n', `${lang}.json`), 'utf8')) as Record<string, unknown>,
    configLanguage: () => language,
    systemLocale: () => 'en',
  });
}
