import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { McpServerConfig } from '../../../../shared/domain/mcp';
import { UnsafeFileError } from '../../../shared/persistence/safe-file';
import { resolveAgentTarget } from '../domain/agent-targets';
import { McpSyncWriter } from './mcp-sync-writer';

let home: string;
const server: McpServerConfig = { id: 'github', name: 'GitHub', command: 'npx', args: ['gh'], enabled: true, env: { TOKEN: 's3cret' } };

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-safety-')); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function write(agent: 'opencode' | 'claude' | 'codex' | 'grok', scope: 'project' | 'global', content: string, managed = [server]) {
  const target = resolveAgentTarget(agent, scope, { home, project: home })!;
  fs.mkdirSync(path.dirname(target.file), { recursive: true });
  fs.writeFileSync(target.file, content);
  const run = () => new McpSyncWriter().write({ agent, target, managed, parentEnv: {} });
  return { target, run, read: () => fs.readFileSync(target.file, 'utf8') };
}

describe('McpSyncWriter with a file it cannot understand', () => {
  it.each([
    ['opencode', 'project', '{\n  // my providers\n  "provider": { "x": 1 }\n}\n'],
    ['grok', 'global', '{"apiKey":"k",}'],
  ] as const)('leaves %s config untouched and fails', (agent, scope, content) => {
    const { run, read } = write(agent, scope, content);
    expect(run).toThrow(UnsafeFileError);
    expect(read()).toBe(content);
  });

  it.runIf(process.platform !== 'win32')('writes a file that carries env secrets as owner-only', () => {
    const { target, run } = write('opencode', 'project', '{}');
    fs.chmodSync(target.file, 0o644);
    run();
    expect(fs.statSync(target.file).mode & 0o777).toBe(0o600);
  });

  it('refuses to duplicate a codex table the user wrote by hand', () => {
    const content = '[mcp_servers.github]\ncommand = "mine"\n';
    const { run, read } = write('codex', 'global', content);
    expect(run).toThrow(/github/);
    expect(read()).toBe(content);
  });

  it('does not strip the block of a server whose id only starts the same', () => {
    const block = '# devia-mcp-start git-hub\n[mcp_servers.git-hub]\ncommand = "a"\n# devia-mcp-end git-hub\n';
    const { run, read } = write('codex', 'global', block, [{ ...server, id: 'git' }]);
    run();
    expect(read()).toContain('[mcp_servers.git-hub]');
    expect(read()).toContain('[mcp_servers.git]');
  });
});
