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
