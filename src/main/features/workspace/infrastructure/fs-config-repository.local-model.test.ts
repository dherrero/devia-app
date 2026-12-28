import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FsConfigRepository } from './fs-config-repository';
import { createEmbeddedKeyBackend, createSecretVault } from '../../../shared/secret-vault';

function withHome(persisted: unknown, body: (repo: FsConfigRepository) => void): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-cfg-local-'));
  const prevHome = process.env['HOME'];
  process.env['HOME'] = tmp;
  try {
    if (!os.homedir().startsWith(tmp)) return;
    const repo = new FsConfigRepository(createSecretVault(undefined, createEmbeddedKeyBackend()));
    if (persisted !== undefined) {
      fs.mkdirSync(repo.deviaDir(), { recursive: true });
      fs.writeFileSync(repo.configPath(), JSON.stringify(persisted));
    }
    body(repo);
  } finally {
    if (prevHome === undefined) delete process.env['HOME'];
    else process.env['HOME'] = prevHome;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const server = { baseUrl: 'http://localhost:1234/v1', token: 'sk-local-secret', contextWindow: 16384, models: ['a'] };

const opened = { ...server, baseUrl: 'http://localhost:1234' };
const onDisk = (repo: FsConfigRepository): string => fs.readFileSync(repo.configPath(), 'utf8');

describe('FsConfigRepository - local model server per agent (S-118)', () => {
  it('seals every token on disk and opens them on load', () => {
    withHome(undefined, (repo) => {
      repo.set({ agentLocalServers: { pi: server, claude: { ...server, token: 'sk-other-secret' } } });
      expect(onDisk(repo)).not.toMatch(/sk-local-secret|sk-other-secret/);
      expect(repo.reload().agentLocalServers).toEqual({ pi: opened, claude: { ...opened, token: 'sk-other-secret' } });
    });
  });

  it('copies the former global server to the four agents and drops it', () => {
    withHome({ localModelServer: server }, (repo) => {
      expect(repo.get().agentLocalServers).toEqual({ pi: opened, opencode: opened, claude: opened, codex: opened });
      expect('localModelServer' in repo.get()).toBe(false);
      repo.set({});
      expect(onDisk(repo)).not.toContain('localModelServer');
      expect(onDisk(repo)).not.toContain('sk-local-secret');
    });
  });

  it('removing every server does not bring the former global one back', () => {
    withHome({ localModelServer: server }, (repo) => {
      repo.set({ agentLocalServers: {} });
      expect(repo.reload().agentLocalServers ?? {}).toEqual({});
    });
  });

  it.each([
    ['load', true],
    ['set', false],
  ])('drops unsupported agents and unusable addresses on %s', (_name, fromDisk) => {
    const servers = { gemini: server, pi: { baseUrl: 'file:///x' }, codex: server } as never;
    withHome(fromDisk ? { agentLocalServers: servers } : undefined, (repo) => {
      if (!fromDisk) repo.set({ agentLocalServers: servers });
      expect(Object.keys(repo.get().agentLocalServers ?? {})).toEqual(['codex']);
    });
  });
});
