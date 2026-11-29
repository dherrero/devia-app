import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

describe('global styles keep code literal (T-632)', () => {
  const scss = fs.readFileSync(path.resolve(__dirname, '../../renderer/styles.scss'), 'utf8');

  it('disables font ligatures on the document body so every code surface inherits it', () => {
    const body = /\n\s*body\s*\{[^}]*\}/.exec(scss)?.[0] ?? /html,\s*body\s*\{[^}]*\}/.exec(scss)?.[0] ?? '';
    expect(body).toContain('font-variant-ligatures: none');
  });
});
