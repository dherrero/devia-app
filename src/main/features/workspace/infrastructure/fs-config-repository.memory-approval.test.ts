import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { FsConfigRepository } from './fs-config-repository';

function withConfig(persisted: unknown, body: (repo: FsConfigRepository) => void): void {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-cfg-mem-'));
  const prev = process.env['HOME'];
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
    if (prev === undefined) delete process.env['HOME']; else process.env['HOME'] = prev;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

describe('memory.requireApproval in the config (S-73)', () => {
  it('is on by default', () => withConfig(undefined, (r) => expect(r.get().memory.requireApproval).toBe(true)));
  it('an old config without the field gets it on', () =>
    withConfig({ memory: { enabled: true } }, (r) => expect(r.get().memory.requireApproval).toBe(true)));
  it('a non-boolean is repaired to on', () =>
    withConfig({ memory: { requireApproval: 'no' } }, (r) => expect(r.get().memory.requireApproval).toBe(true)));
  it('an explicit false is kept', () =>
    withConfig({ memory: { requireApproval: false } }, (r) => expect(r.get().memory.requireApproval).toBe(false)));
});
