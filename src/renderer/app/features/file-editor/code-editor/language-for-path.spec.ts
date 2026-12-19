import { describe, it, expect } from 'vitest';
import { languageForPath } from './language-for-path';

describe('languageForPath', () => {
  it.each(['a.ts', 'a.tsx', 'a.js', 'a.jsx', 'a.mjs', 'a.cjs', 'a.json', 'a.css', 'a.scss', 'a.html', 'a.md', 'a.py', 'a.yml', 'a.yaml'])(
    'returns a language extension for %s',
    async (path) => {
      expect(await languageForPath(path)).not.toBeNull();
    },
  );

  it('is case-insensitive on the extension and ignores folders', async () => {
    expect(await languageForPath('src/app/README.MD')).not.toBeNull();
  });

  it.each(['a.xyz', 'Makefile', 'noext', '.gitignore'])('returns null for %s (plain text)', async (path) => {
    expect(await languageForPath(path)).toBeNull();
  });
});
