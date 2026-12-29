import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import { claudeAgentDef } from '../../cli-adapters/infrastructure/defs/claude';
import { piAgentDef } from '../../cli-adapters/infrastructure/defs/pi';
import { makeSkillResolver } from '../../ui-tools/mcp-server/skill-reader';
import type { WorkerContextBlocks } from '../../../../shared/domain/worker-context';
import {
  contextOf,
  everythingOf,
  runChatPlan,
  runWorkerPlan,
  type CapturedPlan,
  type WorkerPlanOptions,
} from './run-instruction.test-support';

const claude = {
  id: 'claude',
  name: 'Claude Code',
  streamFormat: 'claude-stream-json',
  promptViaStdin: true,
  promptInputFormat: 'stream-json',
} as const;
const pi = { id: 'pi', name: 'Pi' };

type Extra = Partial<Omit<WorkerPlanOptions, 'setting'>>;

/** Everything on; each test turns off the block it is about. */
const ALL: WorkerContextBlocks = {
  method: true, skills: 'all', subagents: true, skillIndex: true, memory: true, codeGraph: true,
  mcpServers: 'all', kanban: 'all', todo: true, cliOwnContext: true, shortPrompt: false,
};

const custom = (blocks: Partial<WorkerContextBlocks>, extra: Extra = {}): CapturedPlan =>
  runWorkerPlan({
    role: 'implementer', agent: pi, ...extra,
    setting: { level: 'custom', blocks: { ...ALL, ...blocks } },
  });
const minimal = (extra: Extra = {}): CapturedPlan =>
  runWorkerPlan({ role: 'implementer', agent: pi, ...extra, setting: { level: 'minimal' } });

const prompt = (run: CapturedPlan): string => [run.systemPrompt, run.plan.turnContext ?? ''].join('\n');
const devia = (run: CapturedPlan): string[] => run.plan.harness.mcp.devia.map((s) => s.id);
const user = (run: CapturedPlan): string[] => run.plan.harness.mcp.user.map((s) => s.id);
const uiTools = (run: CapturedPlan): string[] => contextOf(run).uiTools?.split(',') ?? [];
const uiEnv = (run: CapturedPlan): Record<string, string> =>
  run.plan.harness.mcp.devia.find((s) => s.id === 'devia-ui')?.env ?? {};

describe('per-role context blocks on a worker', () => {
  it('finds the setting of the base project through the worker run key', () => {
    const run = minimal();
    expect(run.calls.lookup).toEqual([['p', 'devia-worker:p:T-9:1']]);
    expect(devia(run)).not.toContain('devia-memory');
  });

  it('method off leaves no trace of the kit', () => {
    const run = custom({ method: false }, { agent: claude });
    expect(run.plan.harness.kit).toBeUndefined();
    expect(run.plan.harness.readDirs).toBeUndefined();
    expect(run.plan.extraAllowedDirs.join()).not.toContain('kits');
    expect(uiEnv(run)['skillsDirs']).not.toContain('kits');
    expect(prompt(run)).not.toContain('KIT-PROMPT-BODY');
    expect(prompt(run)).not.toContain('brainstorming');
    expect(run.calls.starterKits).toBe(0);
  });

  it("skills 'none' hands over no skill", () => {
    expect(custom({ skills: 'none' }).plan.harness.skills).toEqual([]);
  });

  it("skills 'project' keeps only the skills under the worker cwd", () => {
    const run = custom({ skills: 'project' }, { skillsUnderCwd: true });
    expect(run.plan.harness.skills.map((s) => s.name)).toEqual(['project-skill']);
    expect(uiEnv(run)['skillsDirs']).not.toContain('home');
  });

  it("skills 'project' hides the other skills of a linked skill's cache folder", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-skill-cache-'));
    try {
      const cache = path.join(home, 'cache', 'owner-repo');
      for (const name of ['linked', 'unlinked']) {
        fs.mkdirSync(path.join(cache, name), { recursive: true });
        fs.writeFileSync(path.join(cache, name, 'SKILL.md'), `---\ndescription: ${name} one\n---\nBODY\n`);
      }
      const run = custom({ skills: 'project' }, {
        skills: (cwd) => {
          const link = path.join(cwd, '.claude', 'skills', 'linked');
          fs.mkdirSync(path.dirname(link), { recursive: true });
          fs.symlinkSync(path.join(cache, 'linked'), link, 'junction');
          return [{ name: 'linked', description: '', dir: link }];
        },
      });
      const env = uiEnv(run);
      const resolve = makeSkillResolver(
        (env['skillsDirs'] ?? '').split('|'), null, (env['skillOnly'] ?? '').split('|').filter(Boolean));
      const listed = (await resolve('skill', { op: 'list' }))?.text;
      expect(listed).toContain('linked one');
      expect(listed).not.toContain('unlinked');
      expect(await resolve('skill', { op: 'load', name: 'unlinked' })).toMatchObject({ isError: true });
      expect(env['skillOnly']).toContain('kits');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("skills 'all' passes no skill allowlist", () => {
    expect(uiEnv(custom({}))['skillOnly']).toBeUndefined();
  });

  it('memory off takes a memory entry left by an earlier run out of the CLI config', () => {
    expect(custom({ memory: false }).plan.removeMcpIds).toEqual(['devia-memory']);
  });

  it('a limited worker without UI tools takes a stale devia-ui entry out too', () => {
    expect(custom({}, { noUiServer: true }).plan.removeMcpIds).toEqual(['devia-ui']);
  });

  it('a full run asks for no removal', () => {
    expect(runWorkerPlan({ role: 'implementer', agent: pi }).plan.removeMcpIds).toBeUndefined();
    expect(runChatPlan({ agent: pi }).plan.removeMcpIds).toBeUndefined();
  });

  it('memory off does not read the handoff summary recorded in memory', () => {
    const on = custom({}, { handoffFrom: 'other' });
    expect(on.calls.recentHandoff).toBe(1);
    expect(prompt(on)).toContain('RICH-MEMORY-SUMMARY');
    const off = custom({ memory: false }, { handoffFrom: 'other' });
    expect(off.calls.recentHandoff).toBe(0);
    expect(prompt(off)).not.toContain('RICH-MEMORY-SUMMARY');
  });

  it('subagents off hands over none', () => {
    const run = custom({ subagents: false });
    expect(run.plan.harness.subagents).toEqual([]);
    expect(uiEnv(run)['subagentsDir']).toBeUndefined();
  });

  it('does not advertise the skill tool when there is nothing to load', () => {
    expect(uiTools(custom({}))).toContain('skill');
    expect(uiTools(custom({ skills: 'none', subagents: false, method: false }))).not.toContain('skill');
  });

  it('skillIndex off drops the skills index', () => {
    expect(prompt(custom({}))).toContain('## Skills index');
    expect(prompt(custom({ skillIndex: false }))).not.toContain('## Skills index');
  });

  it.each([['pi', pi], ['claude', claude]])('memory off removes every memory surface (%s)', (_n, agent) => {
    const run = custom({ memory: false }, { agent });
    expect(devia(run)).not.toContain('devia-memory');
    expect(prompt(run)).not.toContain('devia-memory');
    expect(prompt(run)).not.toContain('Prior decision');
    expect(run.calls.memoryContext).toBe(0);
    // One-shot and owed to the controller: a worker without memory must not take it.
    expect(run.calls.memoryReinjection).toBe(0);
  });

  it('memory off hands nothing off to memory', () => {
    expect(custom({}, { handoffFrom: 'other' }).calls.memoryHandoff).toBe(1);
    expect(custom({ memory: false }, { handoffFrom: 'other' }).calls.memoryHandoff).toBe(0);
  });

  it('codeGraph off drops the server and its hint', () => {
    expect(prompt(custom({}))).toContain('Code graph:');
    const run = custom({ codeGraph: false });
    expect(devia(run)).not.toContain('devia-code-graph');
    expect(prompt(run)).not.toContain('Code graph:');
    expect(run.calls.codeGraph).toBe(0);
  });

  it('an empty server list means no user server and no code-mode gateway', () => {
    const run = custom({ mcpServers: [] });
    expect(user(run)).toEqual([]);
    expect(run.calls.codeMode).toEqual([]);
  });

  it('a server list keeps only those servers and ignores unknown ids', () => {
    const run = custom({ mcpServers: ['user-two', 'nope'] });
    expect(user(run)).toEqual(['user-two']);
    expect(run.calls.codeMode).toEqual([['user-two']]);
  });

  it.each([
    ['read', [['kanban_get_task']]],
    ['read-comment', [['kanban_get_task', 'kanban_comment']]],
    ['all', []],
  ] as const)('kanban %s passes the matching tool allowlist', (kanban, expected) => {
    expect(custom({ kanban }).calls.kanban).toEqual([expected]);
  });

  it('todo off stops advertising the todo tool', () => {
    expect(uiTools(custom({}))).toContain('todo');
    expect(uiTools(custom({ todo: false }))).not.toContain('todo');
  });

  it.each([['pi', piAgentDef], ['claude', claudeAgentDef]])(
    'a minimal implementer keeps the same tool permissions (%s)',
    (_n, def) => {
      const flags = (run: CapturedPlan): unknown => {
        if (!run.prepared.ok) throw new Error('not prepared');
        const args = run.prepared.run.args;
        return args.flatMap((a, i) =>
          /^--(tools|allowedTools|disallowedTools|permission-mode)$/.test(a) ? [a, args[i + 1]] : []);
      };
      const full = runWorkerPlan({ role: 'implementer', agent: def });
      const small = minimal({ agent: def });
      expect(flags(small)).toEqual(flags(full));
      expect(small.plan.capabilities.disallowedTools).toEqual(full.plan.capabilities.disallowedTools);
      expect(small.plan.capabilities.disallowedTools).not.toEqual(expect.arrayContaining(['Bash']));
    },
  );

  it('a reviewer is resolved with the reviewer setting', () => {
    const run = runWorkerPlan({ role: 'reviewer', agent: pi, setting: { level: 'minimal' } });
    expect(run.calls.kanban).toEqual([[['kanban_get_task']]]);
  });
});

describe('when there is nothing to apply the run is the full one', () => {
  const full = (): unknown => everythingOf(runWorkerPlan({ role: 'implementer', agent: pi, lookup: 'absent' }));

  it('dependency absent ignores the stored setting', () => {
    expect(everythingOf(minimal({ lookup: 'absent' }))).toEqual(full());
  });

  it('no role for the run key', () => {
    expect(everythingOf(minimal({ lookup: () => null }))).toEqual(full());
  });

  it('a lookup that throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const run = minimal({ lookup: () => { throw new Error('boom'); } });
    expect(everythingOf(run)).toEqual(full());
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a chat run never asks', () => {
    expect(runChatPlan({ agent: pi }).calls.lookup).toEqual([]);
  });
});

describe('worker blocks — what the CLI loads by itself', () => {
  it('asks the mapper to block it only when cliOwnContext is off', () => {
    expect(custom({ cliOwnContext: false }).plan.blockCliOwnContext).toBe(true);
    expect(custom({ cliOwnContext: true }).plan).not.toHaveProperty('blockCliOwnContext');
    expect(runChatPlan({ agent: pi }).plan).not.toHaveProperty('blockCliOwnContext');
  });
});
