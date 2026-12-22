import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { searchText } from './text-search';

let root: string;
let outside: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-text-'));
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-text-out-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

const write = (rel: string, content: string): void => {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
};
const run = (pattern: string, opts = {}): ReturnType<typeof searchText> => searchText(root, pattern, { now: () => Date.now(), ...opts });

describe('searchText', () => {
  it('finds a quoted channel in ts, html and json', async () => {
    write('a.ts', "ipcRenderer.invoke('card:answered');\n");
    write('b.html', '<div data-x="card:answered"></div>\n');
    write('c.json', '{"k":"card:answered"}\n');
    const r = await run('card:answered');
    expect(r.hits.map((h) => h.file)).toEqual(['a.ts', 'b.html', 'c.json']);
    expect(r.truncated).toBe(false);
  });

  it('is literal by default', async () => {
    write('a.ts', 'a.b(1);\naXb(2);\n');
    expect((await run('a.b(')).hits.map((h) => h.line)).toEqual([1]);
  });

  it('regex mode and invalid regex', async () => {
    write('a.ts', "'card:a'\n'card:b'\n'card:c'\n");
    expect((await run('card:(a|b)', { regex: true })).hits).toHaveLength(2);
    const bad = await run('(', { regex: true });
    expect(bad.invalidPattern).toBeDefined();
    expect(bad.hits).toEqual([]);
  });

  it('ignoreCase', async () => {
    write('a.ts', 'Hello\n');
    expect((await run('hello')).hits).toHaveLength(0);
    expect((await run('hello', { ignoreCase: true })).hits).toHaveLength(1);
  });

  it('glob restricts the search', async () => {
    write('src/renderer/x.html', 'needle\n');
    write('src/main/y.ts', 'needle\n');
    expect((await run('needle', { glob: 'src/renderer/**/*.html' })).hits.map((h) => h.file)).toEqual(['src/renderer/x.html']);
  });

  it('skips gitignored and node_modules', async () => {
    write('.gitignore', 'ignored/\n');
    write('ignored/a.ts', 'needle\n');
    write('node_modules/p/a.ts', 'needle\n');
    write('ok.ts', 'needle\n');
    expect((await run('needle')).hits.map((h) => h.file)).toEqual(['ok.ts']);
  });

  it('never follows a symlink outside the root', async () => {
    fs.writeFileSync(path.join(outside, 'secret.ts'), 'needle\n');
    try {
      fs.symlinkSync(path.join(outside, 'secret.ts'), path.join(root, 'link.ts'));
      fs.symlinkSync(outside, path.join(root, 'dir'));
    } catch {
      return; // platform without symlink permission
    }
    write('ok.ts', 'needle\n');
    expect((await run('needle')).hits.map((h) => h.file)).toEqual(['ok.ts']);
  });

  it('limit truncates and reports the remainder', async () => {
    write('a.ts', Array.from({ length: 120 }, () => 'needle').join('\n'));
    const r = await run('needle', { limit: 50 });
    expect(r.hits).toHaveLength(50);
    expect(r.total).toBe(120);
    expect(r.truncated).toBe(true);
  });

  it('deadline marks timedOut', async () => {
    for (let i = 0; i < 40; i++) write(`f${String(i).padStart(2, '0')}.ts`, 'x\n');
    let t = 0;
    const r = await searchText(root, 'x', { deadlineMs: 5, now: () => (t += 10) });
    expect(r.timedOut).toBe(true);
  });

  it('context lines 0/1/2', async () => {
    write('a.ts', 'l1\nl2\nneedle\nl4\nl5\n');
    expect((await run('needle')).hits[0]?.before).toBeUndefined();
    const one = (await run('needle', { context: 1 })).hits[0];
    expect([one?.before, one?.after]).toEqual([['l2'], ['l4']]);
    const two = (await run('needle', { context: 2 })).hits[0];
    expect([two?.before, two?.after]).toEqual([['l1', 'l2'], ['l4', 'l5']]);
  });

  it('excludes test files unless asked', async () => {
    write('a.test.ts', 'needle\n');
    write('b.ts', 'needle\n');
    expect((await run('needle')).hits.map((h) => h.file)).toEqual(['b.ts']);
    expect((await run('needle', { includeTests: true })).hits.map((h) => h.file)).toEqual(['a.test.ts', 'b.ts']);
  });
});
