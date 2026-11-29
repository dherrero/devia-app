import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * T-699 — the UI mirrors for right-to-left languages only if component styles use logical
 * properties (`margin-inline-start`, `inset-inline-end`, `text-align: start`…) instead of
 * `margin-left`, `right:`, `text-align: left`. Files that must stay physical are listed with the
 * reason; everything else is held to the rule.
 */
const PHYSICAL = /(?:\b(?:margin|padding)-(?:left|right)\b|\bborder-(?:left|right)\b|text-align:\s*(?:left|right)\b|(?<![-\w])(?:left|right)\s*:)/;

/** Files whose geometry is physical on purpose. */
const EXEMPT: ReadonlyArray<[needle: string, reason: string]> = [
  ['code-graph/components/graph-canvas', 'absolute-positioned graph skeleton, percentages'],
  ['layout/titlebar', 'window-control geometry and centring with left: 50%'],
  ['forms/button/', 'spinner centred with left: 50%'],
  ['_auth-layout', 'marketing layout'],
  ['forms/toggle', 'knob travels with a physical transform'],
  ['command-output-viewer', 'code output gutters stay left to right'],
  ['diff-viewer', 'code diff gutters stay left to right'],
  ['chat-bubbles/diff-view', 'code diff gutters stay left to right'],
  ['marketing', 'public site components'],
  ['forms/datepicker', 'calendar grid geometry'],
  ['layout/tabs/', 'tab underline geometry'],
  ['handoff-divider', 'rules drawn from 100% offsets'],
  ['_dialog', 'dialog chrome'],
];

function scss(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...scss(full));
    else if (e.name.endsWith('.scss')) out.push(full);
  }
  return out;
}

describe('stylesheets use logical properties (T-699)', () => {
  const root = path.resolve(__dirname, '../../');
  const files = [...scss(path.join(root, 'renderer')), ...scss(path.join(root, 'libs'))]
    .filter((f) => !EXEMPT.some(([needle]) => f.includes(needle)));

  it('has no physical left/right declarations outside the documented exceptions', () => {
    const offenders: string[] = [];
    for (const f of files) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (line.includes('physical-ok')) return; // an intentional, commented exception
        const code = line.replace(/\/\*.*?\*\//g, '').replace(/\/\/.*$/, '');
        if (!PHYSICAL.test(code)) return;
        // left/right with a percentage are centring offsets, not start/end placement.
        if (/(?<![-\w])(?:left|right)\s*:[^;]*%/.test(code) && !/(margin|padding|border|text-align)/.test(code)) return;
        offenders.push(`${path.relative(root, f)}:${i + 1}: ${code.trim().slice(0, 80)}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('keeps the documented exceptions few and justified', () => {
    expect(EXEMPT.every(([, reason]) => reason.length > 5)).toBe(true);
    expect(EXEMPT.length).toBeLessThan(20);
  });
});
