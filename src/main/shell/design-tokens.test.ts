import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * T-638 — the branch switcher and the agent picker read `--dv-surface`, `--dv-text`… which
 * do not exist (the tokens are `--dv-surf`, `--dv-fg`…), so their dark hard-coded fallbacks
 * always won and the popups stayed dark on a light theme. Pin the misspelt names out.
 */
const WRONG_TOKENS = /var\(--dv-(surface-hover|surface|text-muted|text|border|accent|radius-md|radius-sm|warning)\b/;

function scssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...scssFiles(full));
    else if (entry.name.endsWith('.scss')) out.push(full);
  }
  return out;
}

describe('design tokens (T-638)', () => {
  it('no stylesheet uses a token name that does not exist', () => {
    const root = path.resolve(__dirname, '../../');
    const offenders = [...scssFiles(path.join(root, 'renderer')), ...scssFiles(path.join(root, 'libs'))]
      .filter((f) => WRONG_TOKENS.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f));
    expect(offenders).toEqual([]);
  });

  it('the real tokens the popups now use are defined', () => {
    const tokens = fs.readFileSync(path.resolve(__dirname, '../../libs/styles/src/lib/_tokens.scss'), 'utf8');
    for (const name of ['--dv-surf', '--dv-fg', '--dv-bor', '--dv-acc', '--dv-surf-2', '--dv-muted', '--dv-warn']) {
      expect(tokens).toContain(`${name}:`);
    }
  });
});
