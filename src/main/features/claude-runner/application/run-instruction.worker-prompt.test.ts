import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setMainTranslate } from '../../../shared/i18n/main-text';
import type { WorkerContextBlocks } from '../../../../shared/domain/worker-context';
import { buildWorkerSystemPrompt } from '../infrastructure/system-prompt';
import { runChatPlan, runWorkerPlan, type CapturedPlan } from './run-instruction.test-support';

const claude = {
  id: 'claude',
  name: 'Claude Code',
  streamFormat: 'claude-stream-json',
  promptViaStdin: true,
  promptInputFormat: 'stream-json',
} as const;
const pi = { id: 'pi', name: 'Pi' };

const WORKER_LINE = 'You are a worker agent dispatched by Devia; nobody can answer questions during this run.';

const ALL: WorkerContextBlocks = {
  method: true, skills: 'all', subagents: true, skillIndex: true, memory: true, codeGraph: true,
  mcpServers: 'all', kanban: 'all', todo: true, cliOwnContext: true, shortPrompt: false,
};

const minimal = (agent: typeof claude | typeof pi = pi): CapturedPlan =>
  runWorkerPlan({ role: 'implementer', agent, setting: { level: 'minimal' } });
const custom = (blocks: Partial<WorkerContextBlocks>, agent: typeof claude | typeof pi = pi): CapturedPlan =>
  runWorkerPlan({ role: 'implementer', agent, setting: { level: 'custom', blocks: { ...ALL, ...blocks } } });
const prompt = (run: CapturedPlan): string => [run.systemPrompt, run.plan.turnContext ?? ''].join('\n');

describe('buildWorkerSystemPrompt', () => {
  it('says nobody answers and keeps the AGENTS.md line', () => {
    const text = buildWorkerSystemPrompt('git', { advertised: [] });
    expect(text.startsWith(WORKER_LINE)).toBe(true);
    expect(text).toContain('AGENTS.md at the repository root');
    expect(text).not.toContain('you can wait for the user');
    expect(text).not.toContain('devia_');
  });

  it('announces the UI tools only when todo is advertised', () => {
    expect(buildWorkerSystemPrompt('git', { advertised: ['todo', 'skill'] })).toContain('devia_todo');
    expect(buildWorkerSystemPrompt('git', { advertised: ['todo', 'skill'] })).toContain('devia_skill');
    expect(buildWorkerSystemPrompt('git', { advertised: ['skill'] })).not.toContain('devia_skill');
  });

  it('never carries the ask-the-user protocol', () => {
    expect(buildWorkerSystemPrompt('git', { advertised: ['ask_user', 'todo'] })).not.toContain('devia_ask_user');
  });
});

describe('a worker with the short prompt', () => {
  it.each([['pi', pi], ['claude', claude]] as const)('uses it instead of the full baseline (%s)', (_n, agent) => {
    const run = minimal(agent);
    expect(run.systemPrompt.startsWith(WORKER_LINE)).toBe(true);
    expect(prompt(run)).not.toContain('you can wait for the user');
    expect(prompt(run)).not.toContain('## Reaching the user');
    expect(prompt(run)).not.toContain('## Not available in this run');
    expect(prompt(run)).toContain('devia_todo');
  });

  it.each([['pi', pi], ['claude', claude]] as const)('keeps the worktree hint of the full run (%s)', (_n, agent) => {
    const heading = (run: CapturedPlan): string | undefined =>
      prompt(run).split('\n').find((line) => /^#+ .*worktree/i.test(line));
    const full = runWorkerPlan({ role: 'implementer', agent });
    expect(heading(full)).toBeDefined();
    expect(heading(minimal(agent))).toBe(heading(full));
  });

  it('is not used when the block is off', () => {
    const run = custom({});
    expect(run.systemPrompt).not.toContain(WORKER_LINE);
    expect(prompt(run)).toContain('you can wait for the user');
    expect(prompt(run)).toContain('## Reaching the user');
  });
});

describe('delivered-context notice', () => {
  beforeEach(() => {
    setMainTranslate((key, params) => (params ? `${key} ${JSON.stringify(params)}` : key));
  });
  afterEach(() => setMainTranslate((key) => key));

  const notices = (run: CapturedPlan): CapturedPlan['notices'] =>
    run.notices.filter((n) => n.label.startsWith('main.run.workerContext'));
  const params = (run: CapturedPlan): { level: string; received: string } =>
    JSON.parse(notices(run)[0]!.label.slice('main.run.workerContext '.length)) as { level: string; received: string };

  it.each([['pi', pi], ['claude', claude]] as const)('a minimal worker gets one (%s)', (_n, agent) => {
    const run = minimal(agent);
    expect(notices(run)).toHaveLength(1);
    expect(notices(run)[0]).toMatchObject({ type: 'status', notice: true });
    expect(params(run).level).toBe('minimal');
    expect(params(run).received).toBe('kanban: read-comment, todo');
  });

  it('names what a custom worker received', () => {
    const run = custom({ memory: false, mcpServers: ['user-two'], kanban: 'read' }, claude);
    expect(notices(run)).toHaveLength(1);
    expect(params(run)).toEqual({
      level: 'custom',
      received: 'method, skills: 2, sub-agents: 1, skill index, code graph, MCP: user-two, kanban: read, todo',
    });
  });

  it('a full worker and a chat run get none', () => {
    expect(notices(runWorkerPlan({ role: 'implementer', agent: pi }))).toEqual([]);
    expect(notices(runWorkerPlan({ role: 'implementer', agent: pi, setting: { level: 'full' } }))).toEqual([]);
    expect(notices(runChatPlan({ agent: pi }))).toEqual([]);
  });
});
