import { describe, expect, it } from 'vitest';
import { minimalBlocks, resolveWorkerBlocks, sanitizeWorkerContext, type WorkerContextBlocks } from './worker-context';

const BASE = {
  method: false,
  skills: 'none',
  subagents: false,
  skillIndex: false,
  memory: false,
  codeGraph: false,
  mcpServers: [],
  todo: true,
  cliOwnContext: false,
  shortPrompt: true,
} as const;

const custom: WorkerContextBlocks = {
  method: true,
  skills: 'project',
  subagents: true,
  skillIndex: true,
  memory: true,
  codeGraph: true,
  mcpServers: ['context7'],
  kanban: 'all',
  todo: false,
  cliOwnContext: true,
  shortPrompt: false,
};

describe('worker context', () => {
  it('gives each role its minimal blocks', () => {
    expect(minimalBlocks('implementer')).toEqual({ ...BASE, kanban: 'read-comment' });
    expect(minimalBlocks('reviewer')).toEqual({ ...BASE, kanban: 'read' });
  });

  it('resolves absent and full to null (today\'s behaviour)', () => {
    expect(resolveWorkerBlocks('implementer', undefined)).toBeNull();
    expect(resolveWorkerBlocks('implementer', {})).toBeNull();
    expect(resolveWorkerBlocks('implementer', { implementer: { level: 'full' } })).toBeNull();
    expect(resolveWorkerBlocks('reviewer', { implementer: { level: 'minimal' } })).toBeNull();
  });

  it('resolves minimal and custom per role', () => {
    expect(resolveWorkerBlocks('reviewer', { reviewer: { level: 'minimal' } })).toEqual(minimalBlocks('reviewer'));
    expect(resolveWorkerBlocks('implementer', { implementer: { level: 'custom', blocks: custom } })).toEqual(custom);
    expect(resolveWorkerBlocks('implementer', { implementer: { level: 'custom' } })).toBeNull();
  });

  it.each([null, undefined, 3, 'x', [], [1]])('sanitises %j to an empty setting', (raw) => {
    expect(sanitizeWorkerContext(raw)).toEqual({});
  });

  it('keeps valid entries and omits full ones', () => {
    expect(sanitizeWorkerContext({
      implementer: { level: 'minimal', blocks: custom },
      reviewer: { level: 'full' },
    })).toEqual({ implementer: { level: 'minimal' } });
    expect(sanitizeWorkerContext({ reviewer: { level: 'custom', blocks: { ...custom, extra: 1 } } }))
      .toEqual({ reviewer: { level: 'custom', blocks: custom } });
    expect(sanitizeWorkerContext({ reviewer: { level: 'custom', blocks: { ...custom, mcpServers: 'all' } } }))
      .toEqual({ reviewer: { level: 'custom', blocks: { ...custom, mcpServers: 'all' } } });
  });

  it.each([
    ['unknown role', { boss: { level: 'minimal' } }],
    ['unknown level', { implementer: { level: 'tiny' } }],
    ['custom without blocks', { implementer: { level: 'custom' } }],
    ['unknown skills value', { implementer: { level: 'custom', blocks: { ...custom, skills: 'some' } } }],
    ['unknown kanban value', { implementer: { level: 'custom', blocks: { ...custom, kanban: 'none' } } }],
    ['non-boolean block', { implementer: { level: 'custom', blocks: { ...custom, memory: 'no' } } }],
    ['non-string server id', { implementer: { level: 'custom', blocks: { ...custom, mcpServers: [1] } } }],
    ['sparse server list', { implementer: { level: 'custom', blocks: { ...custom, mcpServers: new Array(1) } } }],
    ['missing block', { implementer: { level: 'custom', blocks: { method: true } } }],
  ])('drops an entry with %s', (_name, raw) => {
    expect(sanitizeWorkerContext(raw)).toEqual({});
  });
});
