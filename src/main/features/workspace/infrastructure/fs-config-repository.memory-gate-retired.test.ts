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

describe('memory config after the approval gate was retired (S-95)', () => {
  it('has no requireApproval by default', () =>
    withConfig(undefined, (r) => expect(r.get().memory).not.toHaveProperty('requireApproval')));
  it('an old config that still carries the field loads and the field is ignored', () =>
    withConfig({ memory: { enabled: true, requireApproval: true } }, (r) => {
      expect(r.get().memory.enabled).toBe(true);
      expect(r.get().memory).not.toHaveProperty('requireApproval');
    }));
  it('an old config with requireApproval false loads too', () =>
    withConfig({ memory: { enabled: false, requireApproval: false } }, (r) => expect(r.get().memory.enabled).toBe(false)));
});
