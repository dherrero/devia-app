import { describe, expect, it, vi } from 'vitest';

import type { RunId } from '../../../shared/domain/agent';
import type { FeatureContext } from '../../shared/feature';
import { buildGuardsFeature } from './index';

function setup(settings: unknown = undefined) {
  const published: unknown[] = [];
  const audit: unknown[] = [];
  const built = buildGuardsFeature({
    config: { get: () => ({ guards: settings }) as never },
    audit: { append: (e) => { audit.push(e); } },
    gateway: { publish: (e) => { published.push(e); } },
    loadProjectRules: () => [],
  });
  const send = vi.fn();
  built.feature.register({ send, ipc: { handle: vi.fn() }, getMainWindow: () => null } as unknown as FeatureContext);
  return { built, send, published, audit };
}

const run = { runId: 'r1' as RunId, project: 'proj', projectCheckout: '/w/proj', agentId: 'claude' };

describe('buildGuardsFeature', () => {
  it('a hit reaches the renderer and the gateway, with ids only', () => {
    const { built, send, published } = setup();
    built.service.inspect(run, { name: 'Bash', input: { command: 'git push --force origin main' } });
    expect(send).toHaveBeenCalledWith('guard:triggered', expect.objectContaining({ ruleId: 'force-push', action: 'warn', project: 'proj' }));
    expect(published).toEqual([expect.objectContaining({ type: 'guard', project: 'proj', runId: 'r1', ruleId: 'force-push', action: 'warn', agentId: 'claude' })]);
    expect(JSON.stringify([send.mock.calls, published])).not.toContain('origin main');
  });

  it('reads the settings from the config on every call', () => {
    let settings: unknown = { enabled: false };
    const published: unknown[] = [];
    const built = buildGuardsFeature({
      config: { get: () => ({ guards: settings }) as never },
      audit: { append: () => undefined },
      gateway: { publish: (e) => { published.push(e); } },
      loadProjectRules: () => [],
    });
    expect(built.service.inspect(run, { name: 'Bash', input: { command: 'git push -f' } })).toEqual([]);
    settings = undefined;
    expect(built.service.inspect(run, { name: 'Bash', input: { command: 'git push -f' } })).toHaveLength(1);
    expect(published).toHaveLength(1);
  });

  it('a gateway that throws does not break the call', () => {
    const built = buildGuardsFeature({
      config: { get: () => ({}) as never },
      audit: { append: () => undefined },
      gateway: { publish: () => { throw new Error('boom'); } },
      loadProjectRules: () => [],
    });
    expect(() => built.service.inspect(run, { name: 'Bash', input: { command: 'git push -f' } })).not.toThrow();
  });
});
