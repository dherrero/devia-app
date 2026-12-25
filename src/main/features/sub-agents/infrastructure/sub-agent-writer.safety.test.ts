import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SubAgent } from '../../../../shared/domain/sub-agents';
import { SubAgentWriter } from './sub-agent-writer';

let project: string;
const commented = '{\n  // mine\n  "provider": {}\n}\n';
const sub = (agents: SubAgent['agents']): SubAgent => ({ name: 'rev', description: 'd', tools: [], body: 'b', agents }) as SubAgent;
const put = (rel: string, body: string): string => {
  const file = path.join(project, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  return file;
};

beforeEach(() => { project = fs.mkdtempSync(path.join(os.tmpdir(), 'sub-safety-')); });
afterEach(() => fs.rmSync(project, { recursive: true, force: true }));

describe('SubAgentWriter with a config it cannot parse', () => {
  it.each([
    ['gemini', '.gemini/settings.json'],
    ['opencode', 'opencode.json'],
  ] as const)('leaves %s settings untouched and reports it', (cli, rel) => {
    const file = put(rel, commented);
    expect(() => new SubAgentWriter().syncAll(sub([cli]), project)).toThrow(path.basename(rel));
    expect(fs.readFileSync(file, 'utf8')).toBe(commented);
  });

  it('still installs on the other CLIs', () => {
    put('opencode.json', commented);
    expect(() => new SubAgentWriter().syncAll(sub(['opencode', 'claude']), project)).toThrow();
    expect(fs.existsSync(path.join(project, '.claude/agents/rev.md'))).toBe(true);
  });
});
