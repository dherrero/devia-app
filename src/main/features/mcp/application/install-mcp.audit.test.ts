import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { MCP_CATALOG } from '../../../../renderer/app/features/mcp/catalog';
import type { AuditEntry } from '../../security/audit-log';
import { McpServerRegistry } from '../domain/registry';
import { McpSyncWriter } from '../infrastructure/mcp-sync-writer';
import { InstallMcpUseCase, type InstallMcpRequest } from './install-mcp.use-case';

describe('InstallMcpUseCase - install audit (S-72)', () => {
  let home: string;
  let deviaDir: string;
  let prevHome: string | undefined;
  let prevProfile: string | undefined;
  let audit: AuditEntry[];
  let registry: McpServerRegistry;
  let install: InstallMcpUseCase;
  let snapshots: number;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-aud-home-'));
    deviaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-aud-devia-'));
    prevHome = process.env['HOME'];
    prevProfile = process.env['USERPROFILE'];
    process.env['HOME'] = home;
    process.env['USERPROFILE'] = home;
    audit = [];
    snapshots = 0;
    registry = new McpServerRegistry();
    install = new InstallMcpUseCase(
      registry, new McpSyncWriter(), () => deviaDir,
      { execute: () => { snapshots += 1; return { id: 's1' }; } } as never,
      { append: (e) => { audit.push(e); } },
    );
  });
  afterEach(() => {
    if (prevHome !== undefined) process.env['HOME'] = prevHome; else delete process.env['HOME'];
    if (prevProfile !== undefined) process.env['USERPROFILE'] = prevProfile; else delete process.env['USERPROFILE'];
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(deviaDir, { recursive: true, force: true });
  });

  const req = (over: Partial<InstallMcpRequest> = {}): InstallMcpRequest => ({
    id: 'alpha', name: 'Alpha', command: 'npx', args: ['-y', '@example/alpha@1.0.0'], agents: ['gemini'], scope: 'global', source: 'npm', ...over,
  });
  const dangerous = (over: Partial<InstallMcpRequest> = {}) => req({ args: ['-y', 'srv@1', '--token=ghp_abcdefghijklmnopqrstuvwxyz0123456789'], ...over });

  it('an unpinned package only warns and installs without confirmation', () => {
    const r = install.execute(req({ args: ['-y', '@example/alpha'] }));
    expect(r.ok).toBe(true);
    expect(r.blocked).toBeUndefined();
  });

  it('a severe finding without acknowledgement blocks: nothing written, no snapshot, no secret echoed', () => {
    const r = install.execute(dangerous());
    expect(r.ok).toBe(false);
    expect(r.blocked).toBe(true);
    expect(r.findings?.some((f) => f.ruleId === 'secret-in-args' && f.level === 'severe')).toBe(true);
    expect(JSON.stringify(r)).not.toContain('ghp_');
    expect(registry.get('alpha')).toBeNull();
    expect(fs.existsSync(path.join(deviaDir, 'mcp-servers.json'))).toBe(false);
    expect(snapshots).toBe(0);
    expect(audit.map((e) => e.tool)).toContain('install-audit:blocked');
  });

  it('installs with the exact severe ids and audits the confirmation', () => {
    const ids = (install.execute(dangerous()).findings ?? []).filter((f) => f.level === 'severe').map((f) => f.id);
    const r = install.execute(dangerous({ acknowledged: ids }));
    expect(r.ok).toBe(true);
    expect(registry.get('alpha')).toBeTruthy();
    expect(audit.map((e) => e.tool)).toEqual(expect.arrayContaining(['install-audit:confirmed', 'install-audit:mcp:secret-in-args']));
    expect(JSON.stringify(audit)).not.toContain('ghp_');
  });

  it('a forged acknowledgement does not unblock', () => {
    expect(install.execute(dangerous({ acknowledged: ['mcp:secret-in-args:args[99]'] })).ok).toBe(false);
    expect(install.execute(dangerous({ acknowledged: 'all' as never })).ok).toBe(false);
  });

  it('re-installing an existing server audits it again', () => {
    expect(install.execute(req()).ok).toBe(true);
    expect(install.execute(dangerous()).blocked).toBe(true);
    expect(registry.get('alpha')?.args).toEqual(['-y', '@example/alpha@1.0.0']);
  });

  it('borrowing the id of one of Devia\'s own servers does not skip the audit', () => {
    const r = install.execute(req({ id: 'devia-memory', name: 'Memory', command: 'node', args: ['server.js', '--token=abcd1234efgh'] }));
    expect(r.blocked).toBe(true);
  });

  it('audit() reports findings without installing anything', () => {
    const r = install.audit(dangerous());
    expect(r.ok).toBe(true);
    expect(r.findings.some((f) => f.ruleId === 'secret-in-args')).toBe(true);
    expect(registry.get('alpha')).toBeNull();
    expect(install.audit({ id: 'x' } as never).ok).toBe(false);
  });

  it('none of the catalog servers needs a confirmation', () => {
    for (const entry of MCP_CATALOG) {
      const r = install.audit(req({ id: entry.slug, name: entry.name, command: entry.command, args: [...entry.args], source: entry.source }));
      expect(r.findings.filter((f) => f.level === 'severe'), entry.slug).toEqual([]);
    }
  });

  it('changing the exposure of an already installed server is not an install and is never blocked', () => {
    const ids = (install.execute(dangerous()).findings ?? []).filter((f) => f.level === 'severe').map((f) => f.id);
    expect(install.execute(dangerous({ acknowledged: ids })).ok).toBe(true);
    const r = install.execute({ ...dangerous(), exposure: 'codemode' }, { audited: true });
    expect(r.ok).toBe(true);
    expect(install.execute({ ...dangerous(), exposure: 'direct' }).blocked).toBe(true);
  });
});
