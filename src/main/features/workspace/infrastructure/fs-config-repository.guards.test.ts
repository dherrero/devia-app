import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FsConfigRepository } from './fs-config-repository';
import { DEFAULT_GUARD_SETTINGS } from '../../../../shared/domain/guards';

/** Runs `body` with $HOME pointed at a throwaway dir holding `persisted` (if any). */
function withConfigOnDisk(persisted: unknown, body: (repo: FsConfigRepository) => void): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-cfg-guards-'));
  const prevHome = process.env['HOME'];
  process.env['HOME'] = tmp;
  try {
    if (!os.homedir().startsWith(tmp)) return;
    const repo = new FsConfigRepository();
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

describe('FsConfigRepository - guards (S-71)', () => {
  it('defaults: on, every built-in warning, edit-without-read off', () => {
    withConfigOnDisk(undefined, (repo) => {
      expect(repo.get().guards).toEqual(DEFAULT_GUARD_SETTINGS);
    });
  });

  it('repairs a malformed block on disk and fills in the rules it lacks', () => {
    withConfigOnDisk({ guards: { enabled: 'x', rules: { 'force-push': { enabled: false, action: 'stop' }, ghost: { enabled: true } } } }, (repo) => {
      const g = repo.get().guards;
      expect(g?.enabled).toBe(true);
      expect(g?.rules['force-push']).toEqual({ enabled: false, action: 'stop' });
      expect(g?.rules['hard-reset']).toEqual({ enabled: true, action: 'warn' });
      expect(g && 'ghost' in g.rules).toBe(false);
    });
  });

  it('a partial set changes one rule and keeps the others and the master switch', () => {
    withConfigOnDisk({ guards: { enabled: false, rules: { 'hard-reset': { enabled: true, action: 'stop' } } } }, (repo) => {
      repo.set({ guards: { rules: { 'force-push': { enabled: false, action: 'warn' } } } as never });
      const g = repo.get().guards;
      expect(g?.enabled).toBe(false);
      expect(g?.rules['force-push']).toEqual({ enabled: false, action: 'warn' });
      expect(g?.rules['hard-reset']).toEqual({ enabled: true, action: 'stop' });
      expect(repo.reload().guards).toEqual(g);
    });
  });
});
