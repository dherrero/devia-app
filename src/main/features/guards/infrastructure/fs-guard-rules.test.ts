import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { loadProjectGuards } from './fs-guard-rules';

const rule = (id: string, extra = '') =>
  `---\nid: ${id}\nkind: shell\naction: warn\npattern: "${id}-pattern"\n---\nwhy ${id}\n${extra}`;

describe('loadProjectGuards (S-71)', () => {
  let project: string;
  let dir: string;

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-guards-'));
    dir = path.join(project, '.devia', 'guards');
  });
  afterEach(() => fs.rmSync(project, { recursive: true, force: true }));

  const put = (name: string, content: string) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  };

  it('a project without the folder has no rules and no diagnostics', () => {
    expect(loadProjectGuards(project)).toEqual({ rules: [], diagnostics: [] });
  });

  it('loads the valid files in name order and ignores what is not a .md file', () => {
    put('b.md', rule('beta'));
    put('a.md', rule('alpha'));
    put('notes.txt', rule('ignored'));
    put('.hidden.md', rule('hidden'));
    fs.mkdirSync(path.join(dir, 'folder.md'));
    const out = loadProjectGuards(project);
    expect(out.rules.map((r) => r.id)).toEqual(['alpha', 'beta']);
    expect(out.diagnostics).toEqual([]);
  });

  it('an invalid file becomes a diagnostic and does not stop the others', () => {
    put('a.md', rule('alpha'));
    put('b.md', '---\nid: Bad\n---\n');
    const out = loadProjectGuards(project);
    expect(out.rules.map((r) => r.id)).toEqual(['alpha']);
    expect(out.diagnostics).toHaveLength(1);
    expect(out.diagnostics[0]).toMatch(/^b\.md: /);
  });

  it('refuses a symlinked rule file', () => {
    put('a.md', rule('alpha'));
    const outside = path.join(project, 'outside.md');
    fs.writeFileSync(outside, rule('sneaky'));
    fs.symlinkSync(outside, path.join(dir, 'link.md'));
    const out = loadProjectGuards(project);
    expect(out.rules.map((r) => r.id)).toEqual(['alpha']);
    expect(out.diagnostics.some((d) => d.startsWith('link.md'))).toBe(true);
  });

  it('refuses a symlinked guards directory or .devia directory', () => {
    const real = path.join(project, 'real-guards');
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, 'a.md'), rule('alpha'));
    fs.mkdirSync(path.join(project, '.devia'));
    fs.symlinkSync(real, dir);
    expect(loadProjectGuards(project).rules).toEqual([]);

    fs.rmSync(path.join(project, '.devia'), { recursive: true, force: true });
    const realDevia = path.join(project, 'real-devia');
    fs.mkdirSync(path.join(realDevia, 'guards'), { recursive: true });
    fs.writeFileSync(path.join(realDevia, 'guards', 'a.md'), rule('alpha'));
    fs.symlinkSync(realDevia, path.join(project, '.devia'));
    expect(loadProjectGuards(project).rules).toEqual([]);
  });

  it('refuses a file over 8 KiB without reading it', () => {
    put('big.md', rule('big', 'x'.repeat(9000)));
    put('ok.md', rule('ok'));
    const out = loadProjectGuards(project);
    expect(out.rules.map((r) => r.id)).toEqual(['ok']);
    expect(out.diagnostics.some((d) => d.startsWith('big.md'))).toBe(true);
  });

  it('reads at most 20 files and says so', () => {
    for (let i = 0; i < 22; i++) put(`r${String(i).padStart(2, '0')}.md`, rule(`rule-${i}`));
    const out = loadProjectGuards(project);
    expect(out.rules).toHaveLength(20);
    expect(out.diagnostics.join('\n')).toMatch(/20/);
  });

  it('keeps the first of two files with the same id and reports the other', () => {
    put('a.md', rule('same'));
    put('b.md', rule('same'));
    const out = loadProjectGuards(project);
    expect(out.rules).toHaveLength(1);
    expect(out.diagnostics.some((d) => d.startsWith('b.md'))).toBe(true);
  });

  it('never throws on an unreadable file', () => {
    put('a.md', rule('alpha'));
    fs.chmodSync(path.join(dir, 'a.md'), 0o000);
    try {
      expect(() => loadProjectGuards(project)).not.toThrow();
    } finally {
      fs.chmodSync(path.join(dir, 'a.md'), 0o600);
    }
  });

  it('diagnostics never carry the content of a file', () => {
    put('a.md', '---\nid: x\nkind: shell\naction: warn\npattern: "(SECRETPAYLOAD+)+"\n---\n');
    expect(loadProjectGuards(project).diagnostics.join('\n')).not.toContain('SECRETPAYLOAD');
  });
});
