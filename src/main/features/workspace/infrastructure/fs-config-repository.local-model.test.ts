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

describe('FsConfigRepository - local model server (S-117)', () => {
  it('seals the token on disk and opens it on load', () => {
    withHome(undefined, (repo) => {
      repo.set({ localModelServer: server });
      expect(fs.readFileSync(repo.configPath(), 'utf8')).not.toContain('sk-local-secret');
      expect(repo.reload().localModelServer).toEqual({ ...server, baseUrl: 'http://localhost:1234' });
    });
  });

  it('null removes the server', () => {
    withHome(undefined, (repo) => {
      repo.set({ localModelServer: server });
      repo.set({ localModelServer: null as never });
      expect('localModelServer' in repo.reload()).toBe(false);
    });
  });

  it('drops a malformed block read from disk', () => {
    withHome({ localModelServer: { baseUrl: 'file:///x' } }, (repo) => {
      expect('localModelServer' in repo.get()).toBe(false);
    });
  });
});
