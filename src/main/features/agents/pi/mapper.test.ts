import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { McpServerConfig } from '../../../../shared/domain/mcp';
import type { RunId } from '../../../../shared/domain/agent';
import { buildDefaultCapabilities } from '../../../../shared/domain/run-capabilities';
import { piAgentDef } from '../../cli-adapters/infrastructure/defs/pi';
import { makeRunPlan } from '../testing/make-run-plan';
import { PiMapper } from './mapper';

let project: string;
let deviaDir: string;
beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-pi-map-'));
  deviaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-pi-dd-'));
});
afterEach(() => {
  fs.rmSync(project, { recursive: true, force: true });
  fs.rmSync(deviaDir, { recursive: true, force: true });
});

const server = (id: string): McpServerConfig => ({ id, name: id, command: 'node', args: [`${id}.js`], enabled: true });
const mapper = new PiMapper(piAgentDef, { nativeMcp: { deliver: () => ({ file: null, deliveredServerIds: [] }) } });
const planWith = (overrides = {}) => makeRunPlan({
  agentId: 'pi', cwd: project, deviaDir,
  harness: {
    mcp: { devia: [server('devia-kanban'), server('devia-ui')], user: [server('e2e-echo')] },
    skills: [{ name: 'e2e-skill', description: '', dir: path.join(project, '.agents', 'skills', 'e2e-skill') }],
    subagents: [{ name: 'reviewer', description: '', file: '/x/reviewer.md' }],
    isolateExternalMcp: true,
  },
  ...overrides,
});
const prepare = (plan = planWith()) => {
  const prepared = mapper.prepareRun(plan, 'SYS', mapper.resolveDelivery(plan));
  if (!prepared.ok) throw new Error(prepared.error);
  return prepared.run;
};

describe('PiMapper', () => {
  it('does not declare a frozen system prompt', () => {
    expect(mapper.freezesSystemPrompt).toBe(false);
  });

  it('registers the user AND Devia servers in one per-run extension', () => {
    const run = prepare();
    const ext = run.args[run.args.indexOf('-e') + 1] ?? '';
    const source = fs.readFileSync(ext, 'utf8');
    for (const id of ['e2e-echo', 'devia-kanban', 'devia-ui']) expect(source).toContain(`"${id}"`);
    expect(run.mcpServerIds).toEqual(['e2e-echo', 'devia-kanban', 'devia-ui']);
    run.cleanup();
    expect(fs.existsSync(ext)).toBe(false);
  });

  it('passes every Devia skill natively with --skill; sub-agents ride devia_skill', () => {
    const plan = planWith();
    expect(mapper.resolveDelivery(plan)).toMatchObject({ skills: 'native', subagents: 'devia' });
    const run = prepare(plan);
    expect(run.args.slice(run.args.indexOf('--skill'), run.args.indexOf('--skill') + 2))
      .toEqual(['--skill', path.join(project, '.agents', 'skills', 'e2e-skill')]);
  });

  it('strips stale Devia entries from .pi/mcp.json — a file entry would override the registration', () => {
    const file = path.join(project, '.pi', 'mcp.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { 'devia-ui': { command: 'old', __devia_managed: 'devia-ui' } } }));
    prepare();
    expect(fs.existsSync(file)).toBe(false);
  });

  it('system prompt by file, plan-mode read-only tools, native resume', () => {
    const run = prepare(planWith({ mode: 'plan', capabilities: buildDefaultCapabilities('run-1' as RunId, 'plan'), resumeSessionId: 'sess-1' }));
    expect(run.args).toEqual(expect.arrayContaining(['--tools', 'read,grep,find,ls,mcp__*', '--session-id', 'sess-1', '--append-system-prompt']));
    expect(run.stdin).toEqual({ kind: 'session' });
    expect(mapper.isolatesExternalMcp).toBe(false);
  });
});

describe('PiMapper — local model (S-117)', () => {
  const LOCAL = { baseUrl: 'http://h:1', modelId: 'qwen/q3', token: 'sk-secret-1', contextWindow: 16384 };

  it('registers the server in the per-run extension and selects its model, the token only in env', () => {
    const run = prepare(planWith({ model: LOCAL.modelId, localModel: LOCAL }));
    const source = fs.readFileSync(run.args[run.args.indexOf('-e') + 1] ?? '', 'utf8');
    expect(source).toContain('pi.registerProvider("devia-local"');
    expect(source).toContain('"baseUrl": "http://h:1/v1"');
    expect(source).toContain('"apiKey": "$DEVIA_LOCAL_API_KEY"');
    expect(source).toContain('"contextWindow": 16384');
    expect(source).not.toContain('sk-secret-1');
    expect(run.args.slice(run.args.indexOf('--model'), run.args.indexOf('--model') + 2)).toEqual(['--model', 'devia-local/qwen/q3']);
    expect(run.args).not.toContain('--thinking');
    expect(run.args.join(' ')).not.toContain('sk-secret-1');
    expect(run.agentEnv).toEqual({ DEVIA_LOCAL_API_KEY: 'sk-secret-1' });
    run.cleanup();
  });

  it('writes the extension even with no MCP server, and fails rather than run without it', () => {
    const bare = { mcp: { devia: [], user: [] }, skills: [], subagents: [], isolateExternalMcp: false };
    const plan = planWith({ model: LOCAL.modelId, localModel: LOCAL, harness: bare });
    expect(prepare(plan).args).toContain('-e');
    const file = path.join(deviaDir, 'not-a-dir');
    fs.writeFileSync(file, '');
    const broken = planWith({ model: LOCAL.modelId, localModel: LOCAL, deviaDir: file });
    expect(mapper.prepareRun(broken, 'SYS', mapper.resolveDelivery(broken)).ok).toBe(false);
  });
});

describe('PiMapper — blocking what pi loads by itself', () => {
  it('declares that it can block it', () => {
    expect(mapper.canBlockCliOwnContext).toBe(true);
  });

  it('leaves the argv alone without the flag', () => {
    expect(prepare().args).not.toContain('--no-skills');
  });

  it('adds only --no-skills: Devia skills, its extension and the context files stay', () => {
    const plain = prepare().args;
    const blocked = prepare(planWith({ blockCliOwnContext: true })).args;
    const stable = (args: readonly string[]) => args.map((a, i) => (args[i - 1] === '-e' || args[i - 1] === '--append-system-prompt' ? '<file>' : a));
    expect(blocked.filter((a) => a === '--no-skills')).toHaveLength(1);
    expect(stable(blocked.filter((a) => a !== '--no-skills'))).toEqual(stable(plain));
  });
});
