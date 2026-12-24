import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FsConfigRepository } from './fs-config-repository';

describe('FsConfigRepository with a broken file (S-104)', () => {
  it.each(['{ broken', 'null', '[]'])('never turns session cleanup back on: %s', (content) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-config-'));
    const repo = new FsConfigRepository();
    vi.spyOn(repo, 'deviaDir').mockReturnValue(dir);
    fs.writeFileSync(repo.configPath(), content);

    expect(repo.get().sessionRetention).toEqual({ enabled: false, days: 30 });
    repo.set({ agentId: 'claude' });
    expect(JSON.parse(fs.readFileSync(repo.configPath(), 'utf8')).sessionRetention.enabled).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
