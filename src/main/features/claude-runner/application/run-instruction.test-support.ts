/**
 * In-memory fakes for the ports of `RunInstructionUseCase`, shared by its tests,
 * and the two helpers that capture everything a worker / chat run is handed.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { vi } from 'vitest';
import { RunInstructionUseCase } from './run-instruction.use-case';
import { InMemoryProjectRegistry } from '../infrastructure/in-memory-project-registry';
import { StaticMapperRegistry } from '../../agents/infrastructure/static-mapper-registry';
import { McpServerRegistry } from '../../mcp';
import { codeGraphProtocol } from '../../code-graph';
import { buildWorkerPrompt } from '../../cross-agent/application/worker-prompt';
import { createWorkerRegistry } from '../../cross-agent/application/worker-registry';
import { workerContextLookup } from '../../cross-agent';
import type { AppliedWorkerBlocks, WorkerRoleContext } from '../../../../shared/domain/worker-context';
import type { ChatMessage } from '../../../../shared/domain/chat';
import type { AgentRunPlan, DeliveryResolution, PrepareResult, SkillRef } from '../../agents/domain';
import type { NativeConfigDelivery } from '../../agents/shared/native-config-mcp';
import type { CliAdapterRegistry } from '../../cli-adapters';
import type { RuntimeAgentDef } from '../../cli-adapters/domain/runtime-agent-def';
import type { AgentRunner, AgentRunRequest } from '../infrastructure/cli-runner-adapter';
import type { AgentProcessHandle, AgentRunHandlers } from '../domain/ports';
import type {
  AttachmentEnricher,
  ConfigRepository,
  OutboxFlusher,
  SessionStore,
  StateStore,
} from '../../../shared/ports';
import type { TechDetector } from '../../workspace/domain/ports';
import type { DeviaConfig } from '../../../../shared/domain/config';
import type { McpServerConfig } from '../../../../shared/domain/mcp';
import type { UiToolName } from '../../../../shared/domain/ui-tools';
import { DEFAULT_CROSS_AGENT_CONFIG } from '../../../../shared/domain/cross-agent-config';
import { workerRunKey, type WorkerRole } from '../../../../shared/domain/cross-agent';
import type { AttachmentPayload, SavedAttachment } from '../../../../shared/domain/attachment';

export class FakeConfig implements ConfigRepository {
  private cfg: DeviaConfig = {
    workspaceRoot: process.platform === 'win32' ? 'C:\\ws' : '/ws',
    ignoreFolders: [],
    agentId: 'fake-agent',
    agentModels: {},
    agentCliEnv: {},
    agentToolPolicy: {},
    memory: { enabled: true, blockExternalMemory: true, engramImported: false },
    remoteControl: { allowShell: false, mirrorDesktop: false, allowFileSend: true, telegram: { enabled: false, botToken: '', chatId: '' } },
    worktreePerSession: false,
  };
  constructor(private readonly deviaDirPath = '/tmp/.devia-app') {}
  get(): DeviaConfig { return this.cfg; }
  set(partial: Partial<DeviaConfig>): DeviaConfig { this.cfg = { ...this.cfg, ...partial }; return this.cfg; }
  reload(): DeviaConfig { return this.cfg; }
  hasWorkspace(): boolean { return this.cfg.workspaceRoot.length > 0; }
  configPath(): string { return '/tmp/devia.json'; }
  deviaDir(): string { return this.deviaDirPath; }
}

export class FakeState implements StateStore {
  saves = 0;
  load(): void { /* no-op */ }
  save(): void { this.saves++; }
}

export class FakeSessions implements SessionStore {
  newSessionId(): string { return 'sess-' + Math.random().toString(36).slice(2, 8); }
  isValidSessionId(id: string | null | undefined): id is string {
    return typeof id === 'string' && id.length > 0;
  }
  save(): void { /* no-op */ }
  load(): null { return null; }
  list(): [] { return []; }
  deleteOne(): void { /* no-op */ }
  deleteProjectSessions(): void { /* no-op */ }
  collectAllStats(): [] { return []; }
}

export class FakeAttachments implements AttachmentEnricher {
  save(): SavedAttachment { throw new Error('not used'); }
  saveAll(payloads: readonly AttachmentPayload[] = []): SavedAttachment[] {
    return payloads.map((p) => ({ path: `/tmp/.devia-app/attachments/${p.name}`, name: p.name, mime: p.mime, size: p.buffer.byteLength }));
  }
  augmentInstruction(instruction: string, saved: readonly SavedAttachment[]): string {
    void saved;
    return instruction;
  }
}

export class FakeOutbox implements OutboxFlusher {
  flush(): [] { return []; }
}

export class FakeTech implements TechDetector {
  detect(): 'git' { return 'git'; }
}

/**
 * Captures the launch request and exposes the captured handlers so tests can
 * drive the lifecycle event-by-event.
 */
export interface CapturedLaunch {
  req: AgentRunRequest;
  handlers: AgentRunHandlers;
  handle: AgentProcessHandle;
  killSpy: ReturnType<typeof vi.fn>;
  /** The agent's native answer channel (Claude stdin, pi, ACP). */
  answerSpy: ReturnType<typeof vi.fn>;
}

export class FakeRunner implements AgentRunner {
  captured: CapturedLaunch[] = [];
  run(req: AgentRunRequest, handlers: AgentRunHandlers): AgentProcessHandle {
    const killSpy = vi.fn();
    const answerSpy = vi.fn(() => true);
    const handle: AgentProcessHandle = { kill: killSpy, answer: answerSpy };
    this.captured.push({ req, handlers, handle, killSpy, answerSpy });
    return handle;
  }
  /** Convenience accessor for the most recent capture. */
  last(): CapturedLaunch {
    const last = this.captured[this.captured.length - 1];
    if (!last) throw new Error('FakeRunner.last(): nothing captured yet');
    return last;
  }
}

/** A native-config delivery double: every server lands, or none does. */
export function nativeDelivery(delivers: boolean) {
  return {
    deliver: vi.fn((_agentId: string, _cwd: string, servers: readonly McpServerConfig[]): NativeConfigDelivery =>
      delivers ? { file: '/some/file', deliveredServerIds: servers.map((s) => s.id) } : { file: null, deliveredServerIds: [] }),
  };
}

/**
 * The bundled `devia-ui` server with the advertised tools on its argv, like production.
 * The other launch options go in its env (lists joined by `|`) so snapshots see them.
 */
export function uiServer(dir: string, tools: readonly UiToolName[], options: object = {}): McpServerConfig {
  const env = Object.fromEntries(
    Object.entries(options).map(([key, value]) => [key, Array.isArray(value) ? value.join('|') : String(value)]),
  );
  return {
    id: 'devia-ui', name: 'devia-ui', command: 'node', args: ['server.js', '--ui-dir', dir, '--tools', tools.join(',')], enabled: true,
    ...(Object.keys(env).length > 0 && { env }),
  };
}

export function makeDef(overrides: Partial<RuntimeAgentDef> = {}): RuntimeAgentDef {
  const extraArgsSpy = vi.fn(() => ['--extra']);
  return {
    id: 'fake-agent',
    name: 'Fake Agent',
    bin: 'fake',
    versionArgs: ['--version'],
    fallbackModels: [],
    streamFormat: 'plain',
    buildArgs: () => [],
    promptViaStdin: true,
    systemPromptStrategy: 'argv',
    defaultDisallowedTools: ['WebSearch'],
    buildExtraArgs: extraArgsSpy,
    ...overrides,
  };
}

export class FakeRegistry implements CliAdapterRegistry {
  private readonly defs: RuntimeAgentDef[];
  constructor(def: RuntimeAgentDef, others: RuntimeAgentDef[] = []) { this.defs = [def, ...others]; }
  all(): readonly RuntimeAgentDef[] { return this.defs; }
  get(id: string): RuntimeAgentDef | null { return this.defs.find((d) => d.id === id) ?? null; }
  registerAdditional(): void { /* no-op */ }
  installMetaForAgent(): { installUrl?: string; docsUrl?: string } { return {}; }
}

export function enabledServer(id: string): McpServerConfig {
  return { id, name: id, command: 'npx', args: [id], enabled: true };
}

export interface ContextRunOptions {
  agent: Partial<RuntimeAgentDef> & { id: string };
}

export interface WorkerPlanOptions extends ContextRunOptions {
  role: WorkerRole;
  /** The project's context setting for `role`, stored on the base project like the app does. */
  setting?: WorkerRoleContext;
  /** Replaces the real lookup; `'absent'` leaves the dependency out. */
  lookup?: 'absent' | ((project: string, runKey: string) => AppliedWorkerBlocks | null);
  /** Puts the project skill inside the worker's cwd (its worktree). */
  skillsUnderCwd?: boolean;
  /** Replaces the fake skill catalog. */
  skills?: (cwd: string) => SkillRef[];
  /** No `devia-ui` server for this run. */
  noUiServer?: boolean;
  /** The worker's session was last owned by this agent, so the run hands it off. */
  handoffFrom?: string;
}

export interface CapturedPlan {
  plan: AgentRunPlan;
  systemPrompt: string;
  delivery: DeliveryResolution;
  prepared: PrepareResult;
  /** The content of every file the prepared run points at, by normalised path. */
  files: Record<string, unknown>;
  calls: RunCalls;
  /** The status notices the run put in the chat. */
  notices: Array<{ type: string; notice: boolean; label: string }>;
}

/** What the runner asked of its dependencies. */
export interface RunCalls {
  kanban: unknown[][];
  codeMode: string[][];
  codeGraph: number;
  starterKits: number;
  memoryContext: number;
  memoryReinjection: number;
  memoryHandoff: number;
  recentHandoff: number;
  lookup: Array<[string, string]>;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** Every file the argv names, plus the permissions written into the checkout. */
function readRunFiles(plan: AgentRunPlan, prepared: PrepareResult): Record<string, string> {
  const named = prepared.ok ? prepared.run.args.filter((arg) => path.isAbsolute(arg)) : [];
  const candidates = [...named, path.join(plan.cwd, '.claude', 'settings.local.json')];
  return Object.fromEntries(
    candidates
      .filter((file) => fs.existsSync(file) && fs.statSync(file).isFile())
      .map((file) => [file, fs.readFileSync(file, 'utf8')]),
  );
}

/**
 * Runs one turn with every source of context available (kit, project and global
 * skills, a sub-agent, a prompt pack, the skill registry, memory, code graph, two
 * user MCP servers, UI and cross-agent tools) and returns what reached
 * `mapper.prepareRun`, with temp paths and run ids replaced by placeholders.
 */
function capturePlan(opts: ContextRunOptions & Partial<WorkerPlanOptions>, role: WorkerRole | null): CapturedPlan {
  const { agent } = opts;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-worker-context-'));
  try {
    const project = 'p';
    const projectDir = path.join(tmp, project);
    const deviaDir = path.join(tmp, '.devia-app');
    const writeRegistry = (checkout: string): void => {
      fs.mkdirSync(path.join(checkout, '.devia'), { recursive: true });
      fs.writeFileSync(path.join(checkout, '.devia', 'skill-registry.md'), '| skill |');
    };
    writeRegistry(projectDir);
    const subagentFile = path.join(projectDir, '.devia', 'sub-agents', 'helper.md');
    fs.mkdirSync(path.dirname(subagentFile), { recursive: true });
    fs.writeFileSync(subagentFile, '---\nname: helper\ndescription: a sub-agent\n---\nHELPER-BODY\n');

    const config = new FakeConfig(deviaDir);
    config.set({
      workspaceRoot: tmp,
      agentId: agent.id,
      agentModels: { [agent.id]: { model: 'test-model', reasoning: 'high' } },
      agentCliEnv: { [agent.id]: { CLAUDE_CONFIG_DIR: '/devia/cli-config' } },
      crossAgent: { ...DEFAULT_CROSS_AGENT_CONFIG, enabled: true },
    });
    class FixedSessions extends FakeSessions {
      override newSessionId(): string { return 'sess-fixed'; }
    }
    const def = makeDef(agent);
    const mappers = new StaticMapperRegistry({ nativeMcp: nativeDelivery(true), ensureCodexTrust: () => undefined });
    const runner = new FakeRunner();
    let worktree: string | undefined;
    const calls: RunCalls = {
      kanban: [], codeMode: [], codeGraph: 0, starterKits: 0,
      memoryContext: 0, memoryReinjection: 0, memoryHandoff: 0, recentHandoff: 0, lookup: [],
    };
    const registry = new InMemoryProjectRegistry();
    const workers = createWorkerRegistry({ maxConcurrent: 3, maxPerTurn: 8, onChange: () => undefined });
    const runKey = workerRunKey(project, 'T-9', 1);
    if (role !== null) {
      void workers.acquire(project, { taskId: 'T-9', role, agentId: agent.id, turnId: 'turn-1', runKey });
      if (opts.setting !== undefined) registry.getOrCreate(project).workerContext = { [role]: opts.setting };
    }
    if (opts.handoffFrom !== undefined) {
      const owner = registry.getOrCreate(runKey);
      owner.activeSessionId = 'sess-worker';
      owner.agentSessionId = 'native-1';
      owner.agentSessionAgentId = opts.handoffFrom;
    }
    const lookup = opts.lookup === 'absent' ? undefined : opts.lookup ?? workerContextLookup(workers, registry);
    const useCase = new RunInstructionUseCase({
      config,
      sessions: opts.handoffFrom === undefined ? new FixedSessions() : Object.assign(new FixedSessions(), {
        load: () => ({ messages: [{ role: 'user', content: 'EARLIER-TURN' } as unknown as ChatMessage] }),
      }),
      state: new FakeState(),
      registry,
      ...(lookup !== undefined && {
        workerContextOf: (p: string, k: string) => {
          calls.lookup.push([p, k]);
          return lookup(p, k);
        },
      }),
      runner,
      agents: new FakeRegistry(def),
      mappers,
      attachments: new FakeAttachments(),
      outbox: new FakeOutbox(),
      tech: new FakeTech(),
      promptPacks: { getBodies: (ids) => ids.map((id) => `PACK-BODY ${id}`) } as NonNullable<
        ConstructorParameters<typeof RunInstructionUseCase>[0]['promptPacks']
      >,
      mcpServers: new McpServerRegistry([enabledServer('user-one'), enabledServer('user-two')]),
      kanbanMcpServer: (...args) => {
        calls.kanban.push(args.slice(1));
        return enabledServer('devia-kanban');
      },
      codeMode: ({ userServers }) => {
        calls.codeMode.push(userServers.map((s) => s.id));
        return null;
      },
      memoryMcpServer: () => enabledServer('devia-memory'),
      codeGraphMcpServer: () => {
        calls.codeGraph++;
        return enabledServer('devia-code-graph');
      },
      codeGraphProtocol,
      ...(opts.noUiServer !== true && { uiMcpServer: uiServer }),
      harnessCatalog: {
        skills: (cwd) => opts.skills?.(cwd) ?? [
          { name: 'project-skill', description: 'from the project', dir: path.join(opts.skillsUnderCwd ? cwd : projectDir, '.agents', 'skills', 'project-skill') },
          { name: 'global-skill', description: 'from the user', dir: path.join(tmp, 'home', 'skills', 'global-skill') },
        ],
        subagents: () => [
          { name: 'helper', description: 'a sub-agent', file: subagentFile },
        ],
      },
      starterKits: {
        resolve: () => {
          calls.starterKits++;
          return {
            id: 'devia-method',
            dir: '/devia/kits/devia-method/v1',
            skillsDir: '/devia/kits/devia-method/v1/skills',
            prompt: 'KIT-PROMPT-BODY',
          };
        },
      },
      memoryContext: () => {
        calls.memoryContext++;
        return { observations: [], summaries: ['Prior decision: chose X'] };
      },
      consumeMemoryReinjection: () => {
        calls.memoryReinjection++;
        return false;
      },
      saveMemoryHandoff: () => { calls.memoryHandoff++; },
      recentHandoffSummary: () => {
        calls.recentHandoff++;
        return 'RICH-MEMORY-SUMMARY';
      },
      ensureSessionWorktree: (ref) => {
        worktree = ref.worktreeDir;
        writeRegistry(ref.worktreeDir);
        return { ok: true, created: true };
      },
      spawnWorker: async () => '',
      reviewDual: async () => '',
      dualReviewMode: () => 'always',
      assignAgents: { ask: async () => null } as unknown as NonNullable<
        ConstructorParameters<typeof RunInstructionUseCase>[0]['assignAgents']
      >,
      routinesTool: () => ({ text: '' }),
      usableAgentCount: () => 2,
    });

    const mapper = mappers.forDef(def);
    const prepare = vi.spyOn(mapper, 'prepareRun');
    const handlers = {
      onProcessStart: vi.fn(),
      onClaudeOutput: vi.fn(),
      onProcessEnd: vi.fn(),
      onOutboxFile: vi.fn(),
    };
    if (role !== null) {
      // The arguments the spawn-worker use case submits.
      useCase.execute(
        project,
        buildWorkerPrompt({ role, taskId: 'T-9', ...(role === 'reviewer' ? { baseSha: 'abc1234' } : { round: 1 }) }),
        [], handlers, 'apply', ['pack-one'], 'renderer', true,
        runKey, 'sess-worker', agent.id,
      );
    } else {
      useCase.execute(project, 'do the task', [], handlers, 'apply', ['pack-one']);
    }

    const call = prepare.mock.calls[0];
    const result = prepare.mock.results[0];
    prepare.mockRestore();
    if (!call || result?.type !== 'return') throw new Error('mapper.prepareRun did not return');
    const [plan, systemPrompt, delivery] = call;
    const prepared = result.value as PrepareResult;
    // Read before `onDone`, which removes the run's temp files.
    const rawFiles = readRunFiles(plan, prepared);
    runner.last().handlers.onDone(0);

    const roots: Array<[string, string]> = [
      ...(worktree !== undefined ? [[worktree, '<worktree>'] as [string, string]] : []),
      [plan.ui.rendezvousDir, '<ui-dir>'],
      [tmp, '<tmp>'],
      // The prefix only: a bare `/tmp` would also match `<tmp>/.devia-app/tmp` on Linux.
      [path.join(os.tmpdir(), 'devia-system-prompt-'), '<os-tmp>/devia-system-prompt-'],
    ];
    const normalise = (value: string): string => {
      let out = value;
      for (const [root, placeholder] of roots) {
        // As is, and as it reads inside JSON source (escaped backslashes).
        out = out.split(root).join(placeholder).split(JSON.stringify(root).slice(1, -1)).join(placeholder);
      }
      return out
        .split(plan.runId).join('<run>')
        .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<uuid>')
        .replace(/<(tmp|worktree|ui-dir|os-tmp)>[\\/\w.-]*/g, (found) => found.replace(/\\+/g, '/'));
    };
    const clean = <T>(input: T): T =>
      JSON.parse(JSON.stringify(input), (key, value: unknown) => {
        if (key === 'expiresAt') return '<expiresAt>';
        return typeof value === 'string' ? normalise(value) : value;
      }) as T;
    return {
      plan: clean(plan),
      systemPrompt: normalise(systemPrompt),
      delivery: clean(delivery),
      prepared: clean(prepared),
      files: Object.fromEntries(Object.entries(rawFiles).map(([file, text]) => [normalise(file), clean(parseJson(text))])),
      calls,
      notices: handlers.onClaudeOutput.mock.calls
        .map(([line]) => parseJson(line as string) as CapturedPlan['notices'][number])
        .filter((event) => event.type === 'status' && event.notice),
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

export function runWorkerPlan(opts: WorkerPlanOptions): CapturedPlan {
  return capturePlan(opts, opts.role);
}

export function runChatPlan(opts: ContextRunOptions): CapturedPlan {
  return capturePlan(opts, null);
}

/** Everything a run is handed, with multi-line strings split so a diff points at the line. */
export function everythingOf({ plan, delivery, prepared, files }: CapturedPlan): unknown {
  let readable: unknown = prepared;
  if (prepared.ok && 'payload' in prepared.run.stdin) {
    const stdin = { ...prepared.run.stdin, payload: parseJson(prepared.run.stdin.payload) };
    readable = { ...prepared, run: { ...prepared.run, stdin } };
  }
  return JSON.parse(JSON.stringify({ plan, delivery, prepared: readable, files }), (_key, value: unknown) =>
    typeof value === 'string' && value.includes('\n') ? value.split('\n') : value) as unknown;
}

/** The parts of a captured run that make up the agent's context. */
export function contextOf({ plan, systemPrompt }: CapturedPlan) {
  return {
    mcpServerIds: {
      devia: plan.harness.mcp.devia.map((s) => s.id),
      user: plan.harness.mcp.user.map((s) => s.id),
    },
    uiTools: plan.harness.mcp.devia.find((s) => s.id === 'devia-ui')?.args?.at(-1) ?? null,
    skills: plan.harness.skills.map((s) => `${s.name} ${s.dir}`),
    subagents: plan.harness.subagents.map((s) => `${s.name} ${s.file}`),
    kit: plan.harness.kit ?? null,
    readDirs: plan.harness.readDirs ?? [],
    systemPrompt: systemPrompt.split('\n'),
    turnContext: plan.turnContext?.split('\n') ?? null,
  };
}
