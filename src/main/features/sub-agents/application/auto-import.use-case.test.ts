import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SubAgentReader } from '../infrastructure/sub-agent-reader';
import { AutoImportSubAgentsUseCase } from './auto-import.use-case';

describe('AutoImportSubAgentsUseCase containment (S-108 Z2-4)', () => {
  let tmp: string;
  let project: string;
  const agent = (file: string, name: string): void => {
    const abs = path.join(project, '.claude', 'agents', file);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `---\nname: ${name}\ndescription: d\n---\nbody`);
  };
  const run = () => new AutoImportSubAgentsUseCase(new SubAgentReader()).execute(project);
  const devia = (): string => path.join(project, '.devia', 'sub-agents');

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devia-import-')));
    project = path.join(tmp, 'project');
    fs.mkdirSync(project);
    fs.mkdirSync(path.join(tmp, 'outside'));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('never writes outside the catalog, and still imports the rest', () => {
    agent('a.md', '../../../outside/evil');
    agent('b.md', 'missing/dir/x');
    agent('c.md', 'My Agent');

    const result = run();

    expect(fs.readdirSync(path.join(tmp, 'outside'))).toEqual([]);
    expect([...result.imported].sort()).toEqual(['My Agent', 'a', 'b']);
    expect(fs.readdirSync(devia()).sort()).toEqual(['My Agent.md', 'a.md', 'b.md']);
  });

  it.each(['.devia', '.devia/sub-agents'])('writes nothing when %s is a link out of the project', (link) => {
    agent('a.md', 'a');
    fs.mkdirSync(path.dirname(path.join(project, link)), { recursive: true });
    fs.symlinkSync(path.join(tmp, 'outside'), path.join(project, link), 'dir');

    expect(run().imported).toEqual([]);
    expect(fs.readdirSync(path.join(tmp, 'outside'))).toEqual([]);
  });

  it('does not copy in a file from outside the project through a link', () => {
    fs.writeFileSync(path.join(tmp, 'outside', 'secret.md'), 'secret');
    fs.mkdirSync(path.join(project, '.claude', 'agents'), { recursive: true });
    fs.symlinkSync(path.join(tmp, 'outside', 'secret.md'), path.join(project, '.claude', 'agents', 'leak.md'));

    expect(run().imported).toEqual([]);
  });
});
