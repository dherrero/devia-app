import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import { flatten, placeholdersOf } from './i18n-keys';

/**
 * i18n parity gate: every shipped language translates every key of `en`.
 *
 * A missing key falls back to English at runtime, so nothing else makes the gap
 * visible before a release. The fix for a failure here is the translation.
 */
const DIR = path.resolve(__dirname, '..', 'src', 'renderer', 'assets', 'i18n');
const REFERENCE = 'en';

function leafKeys(value: unknown, prefix = ''): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => leafKeys(child, prefix ? `${prefix}.${key}` : key),
  );
}

function keysOf(lang: string): string[] {
  const doc = JSON.parse(
    readFileSync(path.join(DIR, `${lang}.json`), 'utf8'),
  ) as unknown;
  return leafKeys(doc);
}

/** A readable failure: the actual keys, not a count. Capped so a big gap stays legible. */
function report(missing: readonly string[]): string[] {
  if (missing.length <= 15) return [...missing];
  return [...missing.slice(0, 15), `…and ${missing.length - 15} more`];
}

const languages = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

const referenceKeys = keysOf(REFERENCE);
const others = languages.filter((l) => l !== REFERENCE);

describe('i18n parity — bookkeeping', () => {
  it('is not vacuous: a real reference and several languages', () => {
    expect(languages).toContain(REFERENCE);
    expect(others.length).toBeGreaterThan(5);
    expect(referenceKeys.length).toBeGreaterThan(500);
  });
});

describe('i18n parity — whole document', () => {
  it.each(others)('%s translates every key of the reference', (lang) => {
    const present = new Set(keysOf(lang));
    const missing = referenceKeys.filter((key) => !present.has(key));

    expect(report(missing)).toEqual([]);
  });

  it.each(others)('%s has no key the reference lacks', (lang) => {
    const expected = new Set(referenceKeys);
    const extra = keysOf(lang).filter((key) => !expected.has(key));

    expect(report(extra)).toEqual([]);
  });
});

describe('i18n parity — placeholders', () => {
  const reference = flatten(
    JSON.parse(readFileSync(path.join(DIR, `${REFERENCE}.json`), 'utf8')),
  );

  it.each(others)(
    '%s keeps the placeholders of the reference in every key',
    (lang) => {
      const translated = flatten(
        JSON.parse(readFileSync(path.join(DIR, `${lang}.json`), 'utf8')),
      );
      const broken = Object.entries(translated).filter(
        ([key, text]) =>
          placeholdersOf(text).join() !==
          placeholdersOf(reference[key] ?? '').join(),
      );

      expect(report(broken.map(([key]) => key))).toEqual([]);
    },
  );
});
