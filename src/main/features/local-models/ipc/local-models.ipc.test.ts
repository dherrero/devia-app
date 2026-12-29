import { describe, expect, it, vi } from 'vitest';
import type { ProbeResult } from '../../../../shared/domain/local-model';
import type { FeatureContext } from '../../../shared/feature';
import { registerLocalModelsIpc } from './local-models.ipc';

function mount(found: ProbeResult, loaded: Record<string, number>) {
  let handler!: (e: unknown, input: unknown) => Promise<ProbeResult>;
  const ctx = { ipc: { handle: (_c: string, h: typeof handler) => { handler = h; } } } as unknown as FeatureContext;
  const contexts = vi.fn(async () => loaded);
  registerLocalModelsIpc(ctx, async () => found, contexts);
  return { test: (input: unknown) => handler({}, input), contexts };
}

describe('local-models:test', () => {
  const ok: ProbeResult = { ok: true, models: ['qwen'] };

  it('adds the loaded context of the models it lists', async () => {
    const { test, contexts } = mount(ok, { qwen: 4096, unlisted: 1 });
    expect(await test({ baseUrl: 'http://h', token: ' tok ' })).toEqual({ ...ok, loadedContext: { qwen: 4096 } });
    expect(contexts).toHaveBeenCalledWith('http://h', 'tok');
  });

  it('omits the field when nothing is known', async () => {
    expect(await mount(ok, {}).test({ baseUrl: 'http://h' })).toStrictEqual(ok);
  });

  it('asks nothing else after a failed test', async () => {
    const failed: ProbeResult = { ok: false, reason: 'unauthorized' };
    const { test, contexts } = mount(failed, {});
    expect(await test({ baseUrl: 'http://h' })).toEqual(failed);
    expect(contexts).not.toHaveBeenCalled();
  });
});
