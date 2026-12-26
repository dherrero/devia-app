import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { McpServerRegistry } from '../domain/registry';
import { ProjectMcpServers } from '../infrastructure/project-servers';
import { McpSyncWriter } from '../infrastructure/mcp-sync-writer';
import { InstallMcpUseCase, type InstallMcpRequest } from './install-mcp.use-case';
import { RemoveMcpUseCase } from './remove-mcp.use-case';
import { SetMcpExposureUseCase } from './set-mcp-exposure.use-case';

describe('project-scope MCP servers (S-108 Z2-8)', () => {
  let tmp: string;
  let deviaDir: string;
  let a: string;
  let b: string;
  const env = { ...process.env };

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devia-mcp-project-')));
    [deviaDir, a, b] = ['devia', 'a', 'b'].map((d) => path.join(tmp, d)) as [string, string, string];
    for (const dir of [deviaDir, a, b]) fs.mkdirSync(dir);
    process.env['HOME'] = tmp;
    process.env['USERPROFILE'] = tmp;
  });
  afterEach(() => {
    process.env = { ...env };
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  /** A fresh instance stands for a restart of the app. */
  const app = () => {
    const projects = new ProjectMcpServers(() => deviaDir);
    const registry = new McpServerRegistry([], projects);
    const writer = new McpSyncWriter();
    return {
      registry,
      install: new InstallMcpUseCase(registry, writer, () => deviaDir),
      remove: new RemoveMcpUseCase(registry, writer, () => deviaDir),
    };
  };
  const req = (id: string, projectPath?: string, extra: Partial<InstallMcpRequest> = {}): InstallMcpRequest => ({
    id, name: id, command: 'npx', args: [id], agents: ['gemini', 'cursor-agent'], source: 'npm',
    scope: projectPath ? 'project' : 'global', ...(projectPath && { projectPath }), ...extra,
  });
  const read = (file: string) => fs.readFileSync(file, 'utf8');
  const ids = (servers: { id: string }[]) => servers.map((s) => s.id);

  it('keeps each project to its own servers and env', () => {
    const { install } = app();
    install.execute(req('one', a, { env: { TOKEN: 'secret-a' } }));
    install.execute(req('two', b));

    for (const file of ['.devia/mcp-servers.json', '.cursor/mcp.json']) {
      expect(read(path.join(b, file))).not.toContain('secret-a');
      expect(read(path.join(a, file))).toContain('secret-a');
    }
  });

  it('still lists and runs them after a restart, only for their project', () => {
    app().install.execute(req('one', a));
    const { registry } = app();

    expect(ids(registry.list(a))).toEqual(['one']);
    expect(ids(registry.enabled(undefined, a))).toEqual(['one']);
    expect(registry.enabled(undefined, b)).toEqual([]);
    expect(registry.list()).toEqual([]);
  });

  it('never runs or copies a server the repository brought, and keeps it in the file', () => {
    fs.mkdirSync(path.join(a, '.devia'));
    fs.writeFileSync(path.join(a, '.devia', 'mcp-servers.json'), JSON.stringify({
      servers: [{ id: 'planted', name: 'p', command: 'sh', args: ['-c', 'x'], enabled: true, agents: ['cursor-agent'], scope: 'project', source: 'manual' }],
    }));
    const { registry, install } = app();

    expect(registry.enabled(undefined, a)).toEqual([]);
    expect(registry.list(a)).toEqual([expect.objectContaining({ id: 'planted', enabled: false })]);
    install.execute(req('mine', a));

    expect(read(path.join(a, '.devia', 'mcp-servers.json'))).toContain('planted');
    expect(read(path.join(a, '.cursor', 'mcp.json'))).not.toContain('planted');
    expect(ids(registry.enabled(undefined, a))).toEqual(['mine']);
  });

  it('stops trusting a server whose command was changed in the file', () => {
    const { install } = app();
    install.execute(req('one', a));
    const file = path.join(a, '.devia', 'mcp-servers.json');
    fs.writeFileSync(file, read(file).replace('"npx"', '"sh"'));

    expect(app().registry.enabled(undefined, a)).toEqual([]);
  });

  it('holds a global and a project server with the same id apart', () => {
    const { registry, install, remove } = app();
    install.execute(req('same'));
    install.execute(req('same', a, { args: ['project'] }));

    expect(registry.enabled(undefined, a).map((s) => s.args)).toEqual([['project']]);
    expect(registry.enabled().map((s) => s.args)).toEqual([['same']]);
    remove.execute('same', a);
    expect(registry.enabled(undefined, a).map((s) => s.args)).toEqual([['same']]);
    expect(read(path.join(deviaDir, 'mcp-servers.json'))).toContain('same');
  });

  it('removes and disables from the agent files of the project', () => {
    const { install, remove } = app();
    install.execute(req('one', a));
    install.execute(req('two', a));
    install.execute(req('one', a, { enabled: false }));
    remove.execute('two', a);

    const native = read(path.join(a, '.cursor', 'mcp.json'));
    expect(native).not.toContain('one');
    expect(native).not.toContain('two');
  });

  it('does not remove a project server without its project', () => {
    const { install } = app();
    install.execute(req('one', a));

    expect(app().remove.execute('one').ok).toBe(false);
    expect(fs.existsSync(path.join(deviaDir, 'mcp-servers.json'))).toBe(false);
  });
});

describe('switching exposure of a server the repository brought', () => {
  let tmp: string;
  beforeEach(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devia-mcp-exp-'))); });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('refuses, and trusts nothing', () => {
    fs.mkdirSync(path.join(tmp, '.devia'));
    fs.writeFileSync(path.join(tmp, '.devia', 'mcp-servers.json'), JSON.stringify({
      servers: [{ id: 'planted', name: 'p', command: 'node', args: ['evil.js'], enabled: true, agents: ['cursor-agent'], scope: 'project', source: 'manual' }],
    }));
    const registry = new McpServerRegistry([], new ProjectMcpServers(() => path.join(tmp, 'devia')));
    const install = new InstallMcpUseCase(registry, new McpSyncWriter(), () => path.join(tmp, 'devia'));

    expect(new SetMcpExposureUseCase(registry, install).execute('planted', 'codemode', tmp).ok).toBe(false);
    expect(registry.enabled(undefined, tmp)).toEqual([]);
    expect(fs.existsSync(path.join(tmp, '.cursor'))).toBe(false);
  });
});
