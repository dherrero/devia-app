import { describe, expect, it, vi } from 'vitest';

import type { RoleAgentMap } from '../../../../shared/domain/cross-agent';
import { minimalBlocks, type ProjectWorkerContext } from '../../../../shared/domain/worker-context';
import { SetWorkerContextUseCase } from './set-worker-context.use-case';

function build(known: Record<string, string> = { pi: 'cli', codex: 'cli', apiagent: 'api' }) {
  const record: { roleAgents?: RoleAgentMap; workerContext?: ProjectWorkerContext } = {};
  const getOrCreate = vi.fn(() => record as never);
  const save = vi.fn();
  const uc = new SetWorkerContextUseCase({
    agents: { get: (id: string) => (id in known ? { providerType: known[id] } : null) },
    projects: { getOrCreate, find: () => record as never },
    state: { save } as never,
  });
  return { uc, record, save, getOrCreate };
}

const blocks = minimalBlocks('implementer');

describe('SetWorkerContextUseCase', () => {
  it('stores agents and context together and persists state once', () => {
    const { uc, record, save } = build();
    const value = {
      agents: { implementer: 'pi', reviewer: 'main' },
      context: { implementer: { level: 'custom', blocks }, reviewer: { level: 'minimal' } },
    };
    expect(uc.execute('proj', value)).toEqual({ accepted: true, value });
    expect(record.roleAgents).toEqual(value.agents);
    expect(record.workerContext).toEqual(value.context);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('an empty payload clears both, and a full level is stored as absent', () => {
    const { uc, record } = build();
    uc.execute('proj', { agents: { implementer: 'pi' }, context: { implementer: { level: 'minimal' } } });
    expect(uc.execute('proj', { agents: {}, context: { implementer: { level: 'full' } } })).toMatchObject({ accepted: true });
    expect(record.roleAgents).toEqual({});
    expect(record.workerContext).toEqual({});
  });

  it('keeps a stored agent that no longer exists, so other roles and fields still save', () => {
    const { uc, record, save } = build();
    record.roleAgents = { implementer: 'removed', reviewer: 'apiagent' };
    const value = {
      agents: { implementer: 'removed', reviewer: 'apiagent' },
      context: { reviewer: { level: 'minimal' } },
    };
    expect(uc.execute('proj', value)).toEqual({ accepted: true, value });
    expect(record.roleAgents).toEqual(value.agents);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Record<string, string>]>([
    ['changed to another unknown id', { implementer: 'ghost' }],
    ['moved to another role', { implementer: 'removed', reviewer: 'removed' }],
  ])('saves nothing when a removed agent is %s', (_name, agents) => {
    const { uc, record, save } = build();
    record.roleAgents = { implementer: 'removed' };
    expect(uc.execute('proj', { agents, context: {} })).toMatchObject({ accepted: false });
    expect(record).toEqual({ roleAgents: { implementer: 'removed' } });
    expect(save).not.toHaveBeenCalled();
  });

  it.each(['', 42, null, undefined, {}])('rejects the project %j', (project) => {
    const { uc, save, getOrCreate } = build();
    expect(uc.execute(project, { agents: {}, context: {} })).toEqual({ accepted: false, reason: 'INVALID_PROJECT' });
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it.each([null, undefined, 'x', 7, []])('rejects the non-object payload %j', (payload) => {
    const { uc, save, getOrCreate } = build();
    expect(uc.execute('proj', payload)).toEqual({ accepted: false, reason: 'INVALID_PAYLOAD' });
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['unknown agent', { implementer: 'ghost' }],
    ['non-CLI agent', { implementer: 'apiagent' }],
    ['unknown role', { architect: 'pi' }],
    ['non-string agent', { implementer: 3 }],
    ['non-object map', 'pi'],
    ['missing map', undefined],
  ])('saves nothing for an %s, even with a valid context', (_name, agents) => {
    const { uc, record, save, getOrCreate } = build();
    expect(uc.execute('proj', { agents, context: { reviewer: { level: 'minimal' } } })).toMatchObject({ accepted: false });
    expect(record).toEqual({});
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['non-object context', 'minimal'],
    ['missing context', undefined],
    ['array context', []],
    ['unknown role', { architect: { level: 'minimal' } }],
    ['non-object entry', { reviewer: 'minimal' }],
    ['unknown level', { reviewer: { level: 'tiny' } }],
    ['unknown entry key', { reviewer: { level: 'minimal', extra: 1 } }],
    ['custom without blocks', { reviewer: { level: 'custom' } }],
    ['unknown block value', { reviewer: { level: 'custom', blocks: { ...blocks, kanban: 'write' } } }],
    ['non-boolean flag', { reviewer: { level: 'custom', blocks: { ...blocks, memory: 'yes' } } }],
    ['inherited block key', { reviewer: { level: 'custom', blocks: { ...blocks, toString: 1 } } }],
    ['unknown block key', { reviewer: { level: 'custom', blocks: { ...blocks, extra: true } } }],
  ])('saves nothing for an %s, even with valid agents', (_name, context) => {
    const { uc, record, save, getOrCreate } = build();
    expect(uc.execute('proj', { agents: { implementer: 'pi' }, context })).toEqual({
      accepted: false,
      reason: 'INVALID_CONTEXT',
    });
    expect(record).toEqual({});
    expect(getOrCreate).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
