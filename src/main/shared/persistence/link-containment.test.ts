import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpServerConfig } from '../../../shared/domain/mcp';
import { resolveAgentTarget } from '../../features/mcp/domain/agent-targets';
import { McpSyncWriter } from '../../features/mcp/infrastructure/mcp-sync-writer';
import { SubAgentWriter } from '../../features/sub-agents/infrastructure/sub-agent-writer';
import { ensureClaudeDefaults, grantClaudeMcpAccess } from '../claude-defaults';
import { UnsafeFileError, writeFileAtomic } from './safe-file';

// A cloned repository can commit symlinks: a project write must not follow one outside.
let home: string;
let project: string;
const outside = (): string => path.join(home, 'outside.json');
const link = (rel: string, to = outside()): void => {
  const at = path.join(project, rel);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.symlinkSync(to, at);
};
const server: McpServerConfig = { id: 'x', name: 'x', command: 'npx', args: [], enabled: true, env: { T: 's' } };

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'link-home-'));
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'link-proj-'));
  fs.writeFileSync(outside(), '{}');
});
afterEach(() => { for (const d of [home, project]) fs.rmSync(d, { recursive: true, force: true }); });

const untouched = (): void => expect(fs.readFileSync(outside(), 'utf8')).toBe('{}');

describe.runIf(process.platform !== 'win32')('writes inside a project', () => {
  it('refuses a file link, a dangling link and a linked folder that leave the project', () => {
    link('a.json');
    link('dangling.json', path.join(home, 'new/leak.json'));
    link('folder', home);
    for (const rel of ['a.json', 'dangling.json', 'folder/outside.json']) {
      expect(() => writeFileAtomic(path.join(project, rel), 'x', { root: project })).toThrow(UnsafeFileError);
    }
    untouched();
    expect(fs.existsSync(path.join(home, 'new'))).toBe(false);
  });

  it('follows a link that stays inside the project', () => {
    fs.writeFileSync(path.join(project, 'real.json'), 'old');
    link('in.json', path.join(project, 'real.json'));
    writeFileAtomic(path.join(project, 'in.json'), 'new', { root: project });
    expect(fs.readFileSync(path.join(project, 'real.json'), 'utf8')).toBe('new');
  });

  it('MCP, Claude settings and sub-agent writers do not follow one out', () => {
    link('.mcp.json');
    link('.claude/settings.local.json');
    link('.claude/agents/rev.md');
    const target = resolveAgentTarget('claude', 'project', { home, project })!;
    expect(() => new McpSyncWriter().write({ agent: 'claude', target, managed: [server], parentEnv: {} })).toThrow();
    try { grantClaudeMcpAccess(project, ['x']); } catch { /* refused */ }
    expect(() => new SubAgentWriter().syncAll(
      { name: 'rev', description: 'd', tools: [], body: 'b', agents: ['claude'] } as never, project)).toThrow();
    untouched();
  });

  it('Claude defaults are not created through a dangling link', () => {
    link('.claude/settings.local.json', path.join(home, 'global.json'));
    try { ensureClaudeDefaults(project); } catch { /* refused */ }
    expect(fs.existsSync(path.join(home, 'global.json'))).toBe(false);
  });
});
