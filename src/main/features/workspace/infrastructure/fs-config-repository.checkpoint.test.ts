import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { FsConfigRepository } from './fs-config-repository';

/** Runs `body` with $HOME pointed at a throwaway dir holding `persisted` (if any). */
function withConfigOnDisk(persisted: unknown, body: (repo: FsConfigRepository) => void): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-cfg-ckpt-'));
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

describe('FsConfigRepository - checkpoint (S-70)', () => {
  it('defaults to enabled at 50% when there is no config file', () => {
    withConfigOnDisk(undefined, (repo) => {
      expect(repo.get().checkpoint).toEqual({ enabled: true, thresholdPercent: 50 });
    });
  });

  it('repairs a malformed block on disk', () => {
    withConfigOnDisk({ checkpoint: { enabled: 'maybe', thresholdPercent: 500 } }, (repo) => {
      expect(repo.get().checkpoint).toEqual({ enabled: true, thresholdPercent: 95 });
    });
  });

  it('keeps what the user saved across a reload', () => {
    withConfigOnDisk({ checkpoint: { enabled: false, thresholdPercent: 70 } }, (repo) => {
      expect(repo.get().checkpoint).toEqual({ enabled: false, thresholdPercent: 70 });
    });
  });

  it('a partial set merges into the current value instead of resetting the other field', () => {
    withConfigOnDisk({ checkpoint: { enabled: false, thresholdPercent: 70 } }, (repo) => {
      repo.set({ checkpoint: { thresholdPercent: 30 } as never });
      expect(repo.get().checkpoint).toEqual({ enabled: false, thresholdPercent: 30 });
      expect(repo.reload().checkpoint).toEqual({ enabled: false, thresholdPercent: 30 });
    });
  });
});
