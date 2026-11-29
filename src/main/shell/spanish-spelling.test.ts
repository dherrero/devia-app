import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Hard-coded Spanish UI strings live in a few templates next to es.json; a missing accent
 * there is invisible to the i18n tests. This pins the ones reported so far (T-636, T-686).
 */
const BAD_WORDS = [/\bcatalogo\b/i, /\bdescripcion\b/i, /\busara\b/i, /\bQue quieres\b/, /\bsub-agentes\b/i];

const files = [
  'assets/i18n/es.json',
  'app/features/sub-agents/sub-agents-modal.component.html',
  'app/features/projects/create-project-modal/create-project-modal.component.html',
];

describe('Spanish UI spelling (T-636)', () => {
  for (const rel of files) {
    it(`${rel} has no unaccented or inconsistent words from the known-bad list`, () => {
      const text = fs.readFileSync(path.resolve(__dirname, '../../renderer', rel), 'utf8');
      const hits = BAD_WORDS.filter((re) => re.test(text)).map(String);
      expect(hits).toEqual([]);
    });
  }
});
