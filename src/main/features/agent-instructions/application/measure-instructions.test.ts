import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { measureInstructions } from './measure-instructions';

describe('measureInstructions', () => {
  let base: string;
  let project: string;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-instr-'));
    project = path.join(base, 'project');
    fs.mkdirSync(project);
  });

  afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

  const write = (name: string, chars: number, dir = project): void =>
    fs.writeFileSync(path.join(dir, name), 'a'.repeat(chars));

  it('returns null at 40000 chars and a warning at 40001', () => {
    write('AGENTS.md', 40_000);
    expect(measureInstructions(project)).toBeNull();
    write('AGENTS.md', 40_001);
    expect(measureInstructions(project)).toEqual({ file: 'AGENTS.md', chars: 40_001, approxTokens: 10_000 });
  });

  it('counts characters, not bytes', () => {
    fs.writeFileSync(path.join(project, 'AGENTS.md'), 'ñ'.repeat(30_000));
    expect(measureInstructions(project)).toBeNull();
  });

  it('reports the larger of AGENTS.md and CLAUDE.md', () => {
    write('AGENTS.md', 41_000);
    write('CLAUDE.md', 50_000);
    expect(measureInstructions(project)?.file).toBe('CLAUDE.md');
  });

  it('prefers AGENTS.md on a tie', () => {
    write('AGENTS.md', 41_000);
    write('CLAUDE.md', 41_000);
    expect(measureInstructions(project)?.file).toBe('AGENTS.md');
  });

  it('ignores a symlink that resolves outside the project', () => {
    write('secret.md', 50_000, base);
    fs.symlinkSync(path.join(base, 'secret.md'), path.join(project, 'AGENTS.md'));
    expect(measureInstructions(project)).toBeNull();
  });

  it('uses the byte size of a file too big to read', () => {
    write('AGENTS.md', 5 * 1024 * 1024 + 1);
    expect(measureInstructions(project)?.chars).toBe(5 * 1024 * 1024 + 1);
  });

  it('returns null when the file is missing or is a directory', () => {
    expect(measureInstructions(project)).toBeNull();
    fs.mkdirSync(path.join(project, 'AGENTS.md'));
    expect(measureInstructions(project)).toBeNull();
    expect(measureInstructions(path.join(base, 'nope'))).toBeNull();
  });
});
