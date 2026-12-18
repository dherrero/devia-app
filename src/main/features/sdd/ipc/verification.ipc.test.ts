import { describe, expect, it } from 'vitest';

import type { ConfigRepository } from '../../../shared/ports';
import type { DeviaConfig } from '../../../../shared/domain/config';
import { readVerification, writeVerification } from './verification.ipc';

function fakeConfig(initial: Partial<DeviaConfig> = {}): ConfigRepository & { saved: Partial<DeviaConfig>[] } {
  let cfg = { ...initial } as DeviaConfig;
  const saved: Partial<DeviaConfig>[] = [];
  return {
    saved,
    get: () => cfg,
    set: (partial) => {
      saved.push(partial);
      cfg = { ...cfg, ...partial };
      return cfg;
    },
    reload: () => cfg,
    hasWorkspace: () => true,
    configPath: () => '/c',
    deviaDir: () => '/d',
  };
}

const valid = { mode: 'warn', commands: [{ id: 'a', label: 'A', command: 'npm', args: ['test'] }] };

describe('verification IPC helpers', () => {
  it('read returns null when the project has nothing configured', () => {
    expect(readVerification(fakeConfig(), '/p')).toBeNull();
  });

  it('write accepts a valid entry, keeps the other projects, and read returns it', () => {
    const cfg = fakeConfig({ verification: { projects: { '/other': { mode: 'block', commands: [] } } } });
    expect(writeVerification(cfg, '/p', valid)).toEqual({ ok: true });
    expect(readVerification(cfg, '/p')).toEqual(valid);
    expect(cfg.get().verification?.projects['/other']).toBeDefined();
  });

  it('write rejects an invalid shape without saving anything', () => {
    const cfg = fakeConfig();
    const res = writeVerification(cfg, '/p', { mode: 'warn', commands: [{ id: 'a', label: 'A', command: '', args: [] }] });
    expect(res.ok).toBe(false);
    expect(cfg.saved).toHaveLength(0);
  });

  it('write null removes only that project entry', () => {
    const cfg = fakeConfig({ verification: { projects: { '/p': valid as never, '/q': valid as never } } });
    expect(writeVerification(cfg, '/p', null)).toEqual({ ok: true });
    expect(readVerification(cfg, '/p')).toBeNull();
    expect(readVerification(cfg, '/q')).not.toBeNull();
  });
});
