import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { ConfigRepository, SkillListReader } from '../../../shared/ports';
import type { FeatureContext } from '../../../shared/feature';
import { BuildSkillRegistryUseCase } from '../application/build-registry.use-case';
import { registerSkillRegistryIpc } from './skill-registry.ipc';

describe('skill registry IPC (S-108 Z2-14)', () => {
  let tmp: string;
  let project: string;
  const handlers = new Map<string, (event: unknown, arg: string) => unknown>();

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devia-skillreg-ipc-')));
    project = path.join(tmp, 'ws', 'app');
    fs.mkdirSync(project, { recursive: true });
    const reader = {
      list: () => ({ global: [], project: [{ name: 's', description: 'd', scope: 'project', absolutePath: path.join(project, 's'), agents: [] }] }),
    } as unknown as SkillListReader;
    const config = { get: () => ({ workspaceRoot: path.join(tmp, 'ws') }) } as unknown as ConfigRepository;
    const ctx = { ipc: { handle: (c: string, fn: never) => handlers.set(c, fn) }, send: vi.fn() } as unknown as FeatureContext;
    registerSkillRegistryIpc(ctx, new BuildSkillRegistryUseCase(reader), config);
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const refresh = (arg: string) => handlers.get(IPC.skillRegistryRefresh)!(null, arg) as Promise<{ reason: string }>;
  const registry = (): string => path.join(project, '.devia', 'skill-registry.md');

  it('generates the registry from the workspace-relative path the renderer sends', async () => {
    expect((await refresh('app')).reason).toBe('ok');
    expect(fs.existsSync(registry())).toBe(true);
  });

  it('refuses a path outside the workspace', async () => {
    expect((await refresh('../..')).reason).toBe('no-project');
  });

  it('does not write through a committed link', async () => {
    const outside = path.join(tmp, 'zshrc');
    fs.writeFileSync(outside, 'mine');
    fs.mkdirSync(path.dirname(registry()));
    fs.symlinkSync(outside, registry());
    fs.symlinkSync(outside, path.join(project, '.gitignore'));

    await refresh('app');

    expect(fs.readFileSync(outside, 'utf8')).toBe('mine');
  });
});
