import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { LOCAL_DUMMY_TOKEN } from '../../../../shared/domain/local-model';
import type { McpServerConfig } from '../../../../shared/domain/mcp';
import { claudeAgentDef } from '../../cli-adapters/infrastructure/defs/claude';
import { makeRunPlan } from '../testing/make-run-plan';
import { ClaudeMapper } from './mapper';

let project: string;
let deviaDir: string;
beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-claude-map-'));
  deviaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-claude-dd-'));
});
afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
  fs.rmSync(deviaDir, { recursive: true, force: true });
});

const server = (id: string): McpServerConfig => ({ id, name: id, command: 'node', args: [`${id}.js`], enabled: true });
const mapper = (enterprise = false): ClaudeMapper =>
  new ClaudeMapper(claudeAgentDef, { nativeMcp: { deliver: () => ({ file: null, deliveredServerIds: [] }) }, enterpriseMcpConfigPresent: () => enterprise });
const planWith = (overrides = {}) => makeRunPlan({
  agentId: 'claude', cwd: project, deviaDir,
  harness: { mcp: { devia: [server('devia-kanban'), server('devia-ui')], user: [server('github')] }, skills: [], subagents: [], isolateExternalMcp: true },
  ...overrides,
});
const args = (m: ClaudeMapper, plan = planWith()): string[] => {
  const prepared = m.prepareRun(plan, 'SYS', m.resolveDelivery(plan));
  if (!prepared.ok) throw new Error(prepared.error);
  return [...prepared.run.args];
};

describe('ClaudeMapper', () => {
  it('declares that it freezes the system prompt on resume', () => {
    expect(mapper().freezesSystemPrompt).toBe(true);
  });

  it('drops Workflow outside plan mode only', () => {
    expect(mapper().disallowedTools('apply')).toContain('Workflow');
    expect(mapper().disallowedTools('plan')).not.toContain('Workflow');
  });

  it('delivers user + Devia servers through --mcp-config, grants them and isolates external MCP', () => {
    const a = args(mapper());
    const config = JSON.parse(fs.readFileSync(a[a.indexOf('--mcp-config') + 1] ?? '', 'utf8')) as { mcpServers: object };
    expect(Object.keys(config.mcpServers)).toEqual(['github', 'devia-kanban', 'devia-ui']);
    expect(a).toContain('--strict-mcp-config');
    const allow = JSON.parse(fs.readFileSync(path.join(project, '.claude', 'settings.local.json'), 'utf8')).permissions.allow;
    expect(allow).toEqual(expect.arrayContaining(['mcp__github', 'mcp__devia-kanban', 'mcp__devia-ui']));
  });

  it('passes neither MCP flag under an enterprise MCP policy, and says why', () => {
    const plan = planWith();
    expect(mapper(true).resolveDelivery(plan).notices[0]).toMatch(/empresa/);
    const a = args(mapper(true), plan);
    expect(a).not.toContain('--mcp-config');
    expect(a).not.toContain('--strict-mcp-config');
  });

  it('appends the system prompt and resumes natively', () => {
    const a = args(mapper(), planWith({ resumeSessionId: 'sess-9' }));
    expect(a[a.indexOf('--append-system-prompt') + 1]).toBe('SYS');
    expect(a.slice(a.indexOf('--resume'), a.indexOf('--resume') + 2)).toEqual(['--resume', 'sess-9']);
  });

  it('passes Devia sub-agents natively with --agents, except one already in .claude/agents', () => {
    const subDir = path.join(project, '.devia', 'sub-agents');
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(path.join(subDir, 'reviewer.md'), '---\nname: reviewer\ndescription: Reviews\ntools: Read, Grep\nagents: [claude]\n---\nBe strict.');
    fs.writeFileSync(path.join(subDir, 'native.md'), '---\nname: native\ndescription: N\nagents: [claude]\n---\nX');
    fs.mkdirSync(path.join(project, '.claude', 'agents'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'agents', 'native.md'), 'already there');
    const plan = planWith({
      harness: {
        mcp: { devia: [], user: [] }, skills: [], isolateExternalMcp: false,
        subagents: [
          { name: 'reviewer', description: 'Reviews', file: path.join(subDir, 'reviewer.md') },
          { name: 'native', description: 'N', file: path.join(subDir, 'native.md') },
        ],
      },
    });
    const prepared = mapper().prepareRun(plan, 'SYS', mapper().resolveDelivery(plan));
    if (!prepared.ok) throw new Error(prepared.error);
    const a = prepared.run.args;
    const file = a[a.indexOf('--agents') + 1] ?? '';
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      reviewer: { description: 'Reviews', prompt: 'Be strict.', tools: ['Read', 'Grep'] },
    });
    prepared.run.cleanup();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('tells the devia-ui server where to meet the core', () => {
    const plan = planWith();
    const prepared = mapper().prepareRun(plan, 'SYS', mapper().resolveDelivery(plan));
    if (!prepared.ok) throw new Error(prepared.error);
    expect(prepared.run.agentEnv).toMatchObject({ DEVIA_UI_DIR: plan.ui.rendezvousDir, DEVIA_UI_TOOL_TIMEOUT_MS: '300000' });
  });
});

describe('ClaudeMapper turn context', () => {
  it('delivers plan.turnContext as the first content block of the stdin message', () => {
    const plan = planWith({ turnContext: 'CTX', prompt: 'hola' });
    const prepared = mapper().prepareRun(plan, 'SYS', mapper().resolveDelivery(plan));
    if (!prepared.ok) throw new Error(prepared.error);
    const stdin = prepared.run.stdin;
    if (stdin.kind !== 'stream') throw new Error('expected stream stdin');
    const content = (JSON.parse(stdin.payload) as { message: { content: Array<{ text: string }> } }).message.content;
    expect(content.map((b) => b.text)).toEqual(['CTX', 'hola']);
  });
});

describe('ClaudeMapper — local model (S-117)', () => {
  const LOCAL = { baseUrl: 'http://h:1', modelId: 'qwen/q3', token: 'sk-secret-1', contextWindow: 16384 };

  const run = (overrides: object) => {
    const plan = planWith(overrides);
    const prepared = mapper().prepareRun(plan, 'SYS', mapper().resolveDelivery(plan));
    if (!prepared.ok) throw new Error(prepared.error);
    return prepared.run;
  };

  it('redirects Claude Code to the server, every model slot included, and blanks the cloud key', () => {
    const r = run({ model: LOCAL.modelId, localModel: LOCAL, envOverrides: { ANTHROPIC_API_KEY: 'cloud-key' } });
    expect(r.agentEnv).toMatchObject({
      ANTHROPIC_BASE_URL: 'http://h:1',
      ANTHROPIC_AUTH_TOKEN: 'sk-secret-1',
      ANTHROPIC_API_KEY: '',
      CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      ANTHROPIC_SMALL_FAST_MODEL: 'qwen/q3',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'qwen/q3',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'qwen/q3',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'qwen/q3',
      CLAUDE_CODE_SUBAGENT_MODEL: 'qwen/q3',
      CLAUDE_CODE_USE_BEDROCK: '',
      CLAUDE_CODE_USE_VERTEX: '',
    });
    expect(r.args.slice(r.args.indexOf('--model'), r.args.indexOf('--model') + 2)).toEqual(['--model', 'qwen/q3']);
    expect(r.args).not.toContain('--effort');
    const settings = fs.readFileSync(r.args[r.args.indexOf('--settings') + 1] ?? '', 'utf8');
    expect(JSON.parse(settings).env.ANTHROPIC_BASE_URL).toBe('http://h:1');
    expect(settings).not.toContain('sk-secret-1');
    expect(r.args.join(' ')).not.toContain('sk-secret-1');
    r.cleanup();
  });

  it('overrides, from --settings, every credential and provider switch the user\'s settings could carry', () => {
    const r = run({ model: LOCAL.modelId, localModel: LOCAL });
    const raw = fs.readFileSync(r.args[r.args.indexOf('--settings') + 1] ?? '', 'utf8');
    const settings = JSON.parse(raw) as { apiKeyHelper: string; env: Record<string, string> };
    expect(settings.env).toMatchObject({
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      ANTHROPIC_CUSTOM_HEADERS: '',
      CLAUDE_CODE_USE_BEDROCK: '',
      CLAUDE_CODE_USE_VERTEX: '',
      CLAUDE_CODE_USE_FOUNDRY: '',
      CLAUDE_CODE_USE_ANTHROPIC_AWS: '',
      CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: '',
      CLAUDE_CODE_USE_MANTLE: '',
      CLAUDE_CODE_USE_GATEWAY: '',
    });
    // The helper hands over the local token from the environment, never by value.
    expect(settings.apiKeyHelper).toContain('DEVIA_LOCAL_API_KEY');
    expect(raw).not.toContain('sk-secret-1');
    expect(r.agentEnv).toMatchObject({ DEVIA_LOCAL_API_KEY: 'sk-secret-1', ANTHROPIC_CUSTOM_HEADERS: '', CLAUDE_CODE_USE_FOUNDRY: '' });
    r.cleanup();
  });

  it('writes the dummy token as is when the server has none', () => {
    const r = run({ model: LOCAL.modelId, localModel: { ...LOCAL, token: LOCAL_DUMMY_TOKEN } });
    const settings = JSON.parse(fs.readFileSync(r.args[r.args.indexOf('--settings') + 1] ?? '', 'utf8')) as { apiKeyHelper: string; env: Record<string, string> };
    expect(settings.env['ANTHROPIC_AUTH_TOKEN']).toBe(LOCAL_DUMMY_TOKEN);
    expect(settings.apiKeyHelper).toBe(`echo ${LOCAL_DUMMY_TOKEN}`);
    r.cleanup();
  });

  it('sets none of it for a cloud model', () => {
    const r = run({});
    expect(Object.keys(r.agentEnv ?? {})).toEqual(['DEVIA_UI_DIR', 'DEVIA_UI_TOOL_TIMEOUT_MS']);
    r.cleanup();
  });
});

describe('ClaudeMapper — Devia co-author (S-121)', () => {
  const TRAILER = 'Co-authored-by: Devia <contact@devia.rocks>';
  const LOCAL = { baseUrl: 'http://h:1', modelId: 'qwen/q3', token: 'sk-secret-1', contextWindow: 16384 };

  const signing = (coauthor: () => boolean): ClaudeMapper =>
    new ClaudeMapper(claudeAgentDef, { nativeMcp: { deliver: () => ({ file: null, deliveredServerIds: [] }) }, commitCoauthor: coauthor });
  const run = (m: ClaudeMapper, overrides: object = {}) => {
    const plan = planWith(overrides);
    const prepared = m.prepareRun(plan, 'SYS', m.resolveDelivery(plan));
    if (!prepared.ok) throw new Error(prepared.error);
    return prepared.run;
  };
  const settingsFile = (a: readonly string[]): string => a[a.indexOf('--settings') + 1] ?? '';
  const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  const noMcp = { harness: { mcp: { devia: [], user: [] }, skills: [], subagents: [], isolateExternalMcp: false } };

  it('signs commits and PRs as co-authored by Devia through --settings', () => {
    const r = run(signing(() => true));
    const file = settingsFile(r.args);
    expect(read(file)).toEqual({ attribution: { commit: TRAILER, pr: TRAILER } });
    r.cleanup();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('keeps one --settings file for a local model and the signature', () => {
    const r = run(signing(() => true), { model: LOCAL.modelId, localModel: LOCAL });
    expect(r.args.filter((a) => a === '--settings')).toHaveLength(1);
    const settings = read(settingsFile(r.args));
    expect(Object.keys(settings).sort()).toEqual(['apiKeyHelper', 'attribution', 'env']);
    r.cleanup();
  });

  it('passes no --settings when the signature is off and the model is in the cloud', () => {
    const r = run(signing(() => false));
    expect(r.args).not.toContain('--settings');
    r.cleanup();
  });

  it('reads the preference on every run', () => {
    let on = false;
    const m = signing(() => on);
    const off = run(m);
    on = true;
    const signed = run(m);
    expect(off.args).not.toContain('--settings');
    expect(signed.args).toContain('--settings');
    off.cleanup();
    signed.cleanup();
  });

  it('runs unsigned when the file cannot be written, but never with a local model', () => {
    const blocked = path.join(deviaDir, 'not-a-dir');
    fs.writeFileSync(blocked, '');
    const r = run(signing(() => true), { ...noMcp, deviaDir: blocked });
    expect(r.args).not.toContain('--settings');
    r.cleanup();

    const plan = planWith({ ...noMcp, deviaDir: blocked, model: LOCAL.modelId, localModel: LOCAL });
    const m = signing(() => true);
    expect(m.prepareRun(plan, 'SYS', m.resolveDelivery(plan))).toEqual({
      ok: false,
      error: 'Could not write the local model configuration for Claude Code.',
    });
  });
});

describe('ClaudeMapper — blocking what Claude loads by itself', () => {
  const devia = [server('devia-kanban'), server('devia-ui')];
  const skill = { name: 's', description: '', dir: '/skills/s' };
  const blockedPlan = (harness: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => planWith({
    blockCliOwnContext: true,
    harness: { mcp: { devia, user: [] }, skills: [], subagents: [], isolateExternalMcp: false, ...harness },
    ...over,
  });

  it('declares that it can block it', () => {
    expect(mapper().canBlockCliOwnContext).toBe(true);
  });

  it('leaves the argv alone without the flag', () => {
    const a = args(mapper(), planWith({ harness: { mcp: { devia, user: [] }, skills: [], subagents: [], isolateExternalMcp: false } }));
    expect(a).not.toContain('--strict-mcp-config');
    expect(a).not.toContain('--disable-slash-commands');
  });

  it('skips foreign MCP servers and native skills, and touches no settings source', () => {
    const a = args(mapper(), blockedPlan());
    expect(a.filter((x) => x === '--strict-mcp-config')).toHaveLength(1);
    expect(a).toContain('--disable-slash-commands');
    expect(a).toContain('--mcp-config');
    for (const flag of ['--setting-sources', '--bare', '--safe-mode', '--restricted']) expect(a).not.toContain(flag);
  });

  it('does not repeat --strict-mcp-config when external MCP is already isolated', () => {
    const a = args(mapper(), blockedPlan({ isolateExternalMcp: true }));
    expect(a.filter((x) => x === '--strict-mcp-config')).toHaveLength(1);
  });

  it('keeps skills loading when the kit is on: the flag would remove its skills too', () => {
    const a = args(mapper(), blockedPlan({ kit: { id: 'devia-method', dir: '/kit' } }));
    expect(a).not.toContain('--disable-slash-commands');
    expect(a).toContain('--strict-mcp-config');
  });

  it('blocks native skills when Devia serves the allowed ones through devia_skill', () => {
    expect(args(mapper(), blockedPlan({ skills: [skill] }))).toContain('--disable-slash-commands');
  });

  it('keeps native skills when Devia cannot deliver the allowed ones', () => {
    const a = args(mapper(true), blockedPlan({ skills: [skill] }));
    expect(a).not.toContain('--disable-slash-commands');
    expect(a).not.toContain('--strict-mcp-config');
  });
});
