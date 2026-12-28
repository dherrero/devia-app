import { describe, expect, it, vi } from 'vitest';
import { AGENT_DEFS } from '../../cli-adapters/infrastructure/registry';
import { StaticMapperRegistry } from '../infrastructure/static-mapper-registry';
import { makeRunPlan } from '../testing/make-run-plan';
import { CodexMapper } from './mapper';

const nativeMcp = { deliver: () => ({ file: null, deliveredServerIds: [] }) };
const def = (id: string) => AGENT_DEFS.find((d) => d.id === id)!;

describe('CodexMapper', () => {
  it('is the mapper codex runs on', () => {
    expect(new StaticMapperRegistry({ nativeMcp }).forDef(def('codex'))).toBeInstanceOf(CodexMapper);
  });

  it('trusts the run folder before launching, and no other agent does', () => {
    const ensureCodexTrust = vi.fn();
    const registry = new StaticMapperRegistry({ nativeMcp, ensureCodexTrust });
    for (const id of ['codex', 'gemini']) {
      const mapper = registry.forDef(def(id));
      const plan = makeRunPlan();
      mapper.prepareRun(plan, 'system', mapper.resolveDelivery(plan));
    }
    expect(ensureCodexTrust).toHaveBeenCalledTimes(1);
  });
});

describe('CodexMapper — local model (S-117)', () => {
  const LOCAL = { baseUrl: 'http://h:1', modelId: 'qwen/q3', token: 'sk-secret-1', contextWindow: 16384 };

  const run = (overrides: object) => {
    const mapper = new StaticMapperRegistry({ nativeMcp }).forDef(def('codex'));
    const plan = makeRunPlan({ agentId: 'codex', ...overrides });
    const prepared = mapper.prepareRun(plan, 'system', mapper.resolveDelivery(plan));
    if (!prepared.ok) throw new Error(prepared.error);
    return prepared.run;
  };

  it.each([{}, { resumeSessionId: 'thread-1' }])('defines the provider with -c overrides (%j)', (extra) => {
    const r = run({ model: LOCAL.modelId, localModel: LOCAL, ...extra });
    const overrides = r.args.filter((_, i) => r.args[i - 1] === '-c');
    expect(overrides).toEqual(expect.arrayContaining([
      'model_provider="devia-local"',
      'model_providers.devia-local.name="Devia local"',
      'model_providers.devia-local.base_url="http://h:1/v1"',
      'model_providers.devia-local.env_key="DEVIA_LOCAL_API_KEY"',
      'model_providers.devia-local.wire_api="responses"',
      'model_context_window=16384',
    ]));
    expect(r.args.slice(r.args.indexOf('--model'), r.args.indexOf('--model') + 2)).toEqual(['--model', 'qwen/q3']);
    expect(r.args.join(' ')).not.toContain('sk-secret-1');
    expect(r.args.join(' ')).not.toContain('model_reasoning_effort');
    expect(r.agentEnv).toEqual({ DEVIA_LOCAL_API_KEY: 'sk-secret-1' });
  });

  it('adds nothing for a cloud model', () => {
    const r = run({ model: 'gpt-5' });
    expect(r.args.join(' ')).not.toContain('devia-local');
    expect(r.agentEnv).toBeUndefined();
  });
});
