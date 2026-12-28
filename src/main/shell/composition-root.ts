import { setMainTranslate } from '../shared/i18n/main-text';
import { ipcMain, app, safeStorage, type BrowserWindow } from 'electron';
import * as fs from 'node:fs';
import { resolveInsideWorkspace } from '../shared/workspace-paths';
import * as os from 'os';
import * as path from 'path';
import type { Feature, FeatureContext, SendToRenderer } from '../shared/feature';
import type { RendererEvents } from '../../shared/contracts/events';
import type { StateStore } from '../shared/ports';
import { FileAgentAuditLog } from '../features/security/audit-log';
import {
  HandoffSummariser,
  UnavailableAuxiliaryLLMClient,
  type AuxiliaryLLMClient,
  selectAuxiliaryClient,
} from '../features/context-compression';

// Feature factories
import {
  buildWorkspaceFeature,
  FsConfigRepository,
  FsTechDetector,
  FsWorkspaceScanner,
  ListProjectsUseCase,
} from '../features/workspace';
import { buildClaudeRunnerFeature, InMemoryProjectRegistry } from '../features/claude-runner';
import { buildCliAdaptersFeature } from '../features/cli-adapters';
import { purgeOldRawLogs } from '../features/cli-adapters/infrastructure/raw-stream-logger';
import {
  buildSessionsFeature,
  FsSessionStore,
  loadRetentionDays,
  PruneSessionsUseCase,
  rememberActiveSessions,
} from '../features/sessions';
import { buildSessionImportFeature } from '../features/session-import';
import { buildSessionStats } from '../../shared/domain/session-stats';
import type { StatsSourceMessage } from '../../shared/domain/session-stats';
import { buildStatusFeature } from '../features/status';
import { buildGitFeature } from '../features/git';
import { buildComposeFeature } from '../features/docker-compose';
import { buildCloneFeature } from '../features/clone';
import { buildVoiceFeature } from '../features/voice';
import {
  buildAttachmentsFeature,
  createAttachmentEnricher,
} from '../features/attachments';
import { buildOutboxFeature, createOutboxFlusher } from '../features/outbox';
import {
  buildPinnedProjectsFeature,
  InMemoryPinnedStore,
} from '../features/pinned-projects';
import { buildShellFeature } from '../features/shell';
import { buildAutoUpdateFeature } from '../features/auto-update';
import { buildClaudeLoginFeature, createClaudeLoginService } from '../features/claude-login';
import { buildQueueFeature } from '../features/queue';
import { buildTerminalFeature } from '../features/terminal';
import { buildSkillsFeature } from '../features/skills';
import { buildProjectTreeFeature } from '../features/project-tree';
import { buildFileEditorFeature } from '../features/file-editor';
import { buildPromptPacksFeature } from '../features/prompt-packs';
import { buildMcpFeature } from '../features/mcp';
import { migrateLegacyMcpPaths } from '../features/mcp/infrastructure/legacy-path-migration';
import { buildSkillRegistryFeature } from '../features/skill-registry';
import { buildSnapshotFeature } from '../features/snapshot';
import { buildSubAgentsFeature, SubAgentReader } from '../features/sub-agents';
import { createHarnessCatalog } from '../features/claude-runner/infrastructure/harness-catalog';
import { relocateProjectData } from '../shared/persistence/project-data';
import { projectKey } from '../shared/project-key';
import { KanbanStore } from '../features/sdd/kanban/infrastructure/kanban-store';
import { MemoryStore } from '../features/memory/infrastructure/memory-store';
import { buildSddFeature } from '../features/sdd';
import { buildRoutinesFeature, createCliRoutineGit, type AgentRoutinesCall } from '../features/routines';
import { createRoutineWorktrees } from './routine-worktrees';
import { buildKeepAwakeFeature } from '../features/keep-awake';
import { buildLocalModelsFeature, probeLoadedContext, probeLocalServer } from '../features/local-models';
import { buildAgentInstructionsFeature } from '../features/agent-instructions';
import { buildMemoryFeature } from '../features/memory';
import { buildCodeGraphFeature, codeGraphProtocol } from '../features/code-graph';
import { buildCodeModeFeature } from '../features/code-mode';
import { buildStarterKitsFeature } from '../features/starter-kits';
import { createEffectiveAgentResolver } from '../shared/effective-agent-resolver';
import { SessionAgentIndex } from '../shared/session-agent-index';
import { prepareHandoffsAfterAgentChange } from './agent-switch-handoff';
import { buildUiToolsFeature } from '../features/ui-tools';
import { enterpriseMcpConfigPresent } from '../features/claude-runner/infrastructure/enterprise-mcp-detector';
import { NativeConfigMcpDelivery, StaticMapperRegistry } from '../features/agents';
import { ensureCodexTrust } from '../shared/codex-defaults';
import { buildContextRecoveryFeature } from '../features/context-recovery';
import {
  buildTelegramControllerFeature,
  createCommandRouter,
  ConfigActiveProjectStore,
  createShellRunner,
} from '../features/telegram-controller';
import { RunGateway } from '../shared/run-gateway';
import { buildCrossAgentFeature } from '../features/cross-agent';
import { createGitRunner } from '../features/cross-agent/infrastructure/git-runner';
import { buildCheckpointFeature } from '../features/checkpoint';
import { buildGuardsFeature } from '../features/guards';
import { contextPercentOf } from '../../shared/domain/checkpoint';
import { ensureWorktreeSync } from '../features/git/infrastructure/cli-git-worktree-manager';
import { resolveAndValidateCwd } from '../features/cli-adapters/infrastructure/resolve-cwd';
import { RunModeStore } from '../shared/run-mode-store';
import { ConfigChangeBus } from '../shared/config-change-bus';
import { createLanguageFileLoader } from '../shared/i18n/load-language-file';
import { createTranslator, type Translate } from '../shared/i18n/translator';
import { seedRunModes } from '../shared/seed-run-modes';
import type { RunMode } from '../../shared/domain/run-capabilities';
import { auditSendFile } from '../shared/outbound-file-gate';
import { AgentTranscriptLogger, purgeOldTranscripts } from '../shared/agent-transcript-logger';
import { createSecretVault, createEmbeddedKeyBackend } from '../shared/secret-vault';

// IPC channels
import { IPC } from '../../shared/contracts/ipc-channels';

// Baked-at-boot constants exposed via the bridge
import { DEVIA_SAAS_URL } from '../config/saas-url';

// Cross-feature persistence
import { FsStateStore } from '../shared/persistence/fs-state-store';

export interface BootstrapOptions {
  getMainWindow(): BrowserWindow | null;
}

export interface BootstrapResult {
  readonly features: readonly Feature[];
  readonly ctx: FeatureContext;
  /** Main-process i18n, for what the shell draws itself (context menu). */
  readonly translate: Translate;
}

/**
 * Composition root.
 *
 * Builds infrastructure singletons in topological order, then wires every
 * feature with the cross-cutting ports it needs. The order is dictated by
 * the dependency graph; the comments mark which feature owns which port.
 *
 * The `features` array assembled at the end is the single seam for future
 * modular monetization: a `LicenseGate` reading from disk/network returns a
 * `Set<FeatureId>` that filters this list before registration.
 */
export function bootstrap(opts: BootstrapOptions): BootstrapResult {
  const send: SendToRenderer = <K extends keyof RendererEvents>(channel: K, payload: RendererEvents[K]) => {
    const win = opts.getMainWindow();
    // Runs stopped while quitting still report after the window is gone.
    if (win && !win.isDestroyed?.()) win.webContents.send(channel, payload);
  };
  const ctx: FeatureContext = {
    ipc: ipcMain,
    send,
    getMainWindow: opts.getMainWindow,
  };

  // ── Phase 1: cross-cutting singletons. Pure construction; no IPC yet. ────
  // E-DSK-14 #334: seal the Telegram bot token at rest with the OS keychain.
  // Prefer the OS keychain; fall back to an app-embedded AES key so the token
  // is never stored in plaintext on machines without a keychain (e.g. WSL).
  const config       = new FsConfigRepository(createSecretVault(safeStorage, createEmbeddedKeyBackend())); // workspace owns
  const tech         = new FsTechDetector(config);        // workspace owns
  const registry     = new InMemoryProjectRegistry();     // claude-runner owns
  const pinnedStore  = new InMemoryPinnedStore();         // pinned owns
  const sessionStore = new FsSessionStore(config);        // sessions owns
  // S-104: which sessions were active when the app started, taken before any
  // save can drop projects whose folder is temporarily missing.
  let activeAtStartup: ReadonlySet<string> | null = null;
  const runGateway   = new RunGateway();                  // E-DSK-14 (runner ↔ remote)
  const configChanges = new ConfigChangeBus();            // saved-config changes: workspace publishes, claude-runner reacts (S-45)
  const translator   = createTranslator({               // main-process i18n (S-107), same JSON as the renderer
    load: createLanguageFileLoader(app.getAppPath()),
    configLanguage: () => config.get().language,
    systemLocale: () => app.getLocale(),
  });
  setMainTranslate(translator.t);
  const runModes     = new RunModeStore();                // run mode per session, shared app ↔ Telegram
  const claudeLogin  = createClaudeLoginService();         // one login at a time, shared by the app and Telegram

  // Run mode sync. The desktop pushes its changes in; changes that originate in
  // main (Telegram, a session reset) are pushed to the renderer. A desktop
  // change is echoed to the chat so Telegram sees it without asking /status.
  const MODE_NAME: Record<RunMode, string> = { plan: 'Plan', apply: 'Apply', 'apply-yolo': 'YOLO' };
  ipcMain.handle(IPC.runModeSet, (_e, project: string, mode: RunMode) => {
    runModes.set(project, mode, 'desktop');
  });
  ipcMain.handle(IPC.runModeGet, () => runModes.entries());
  runModes.subscribe((project, mode, source) => {
    if (source !== 'desktop') send('runMode:changed', { project, mode });
    else if (config.get().remoteControl.mirrorDesktop === true) {
      telegramBuilt.controller
        .push(`🧭 *[${project.split('/').pop() ?? project}]* Modo → ${MODE_NAME[mode]}`)
        .catch(() => { /* the echo is best-effort */ });
    }
  });

  // Dev-only readable transcript: mirror every run's lifecycle to a Markdown
  // log under <deviaDir>/agent-logs so `npm run dev:all:live` produces a clean,
  // per-session record of "everything the agents answer" (agent + model + full
  // message). Gated on --dev (serve/serve:live pass it) so packaged builds never
  // write it; opt-in elsewhere via DEVIA_AGENT_TRANSCRIPT=1.
  if (process.argv.includes('--dev') || process.env['DEVIA_AGENT_TRANSCRIPT'] === '1') {
    const transcriptDir = path.join(config.deviaDir(), 'agent-logs');
    runGateway.subscribe(
      new AgentTranscriptLogger({
        dir: transcriptDir,
        startedAt: new Date(),
        modelFor: (agentId) => config.get().agentModels[agentId]?.model,
      }).onEvent,
    );
    purgeOldTranscripts({ dir: transcriptDir });
  }
  const attachments  = createAttachmentEnricher(config);  // attachments owns
  const outbox       = createOutboxFlusher(config);       // outbox owns
  // TS-CLI-12 Phase 4: audit log persisted to <userData>/audit.log
  const auditLog     = new FileAgentAuditLog(path.join(app.getPath('userData'), 'audit.log'));

  // ── Phase 2: state store. Aggregates every persisted concern; downstream
  //    use cases call `state.save()` after their mutations. Built before
  //    feature factories so they receive a real reference rather than a
  //    proxy. ──────────────────────────────────────────────────────────────
  const stateStore: StateStore = new FsStateStore({
    config,
    registry,
    pinned: pinnedStore,
    sessions: sessionStore,
  });

  // ── Phase 3: build features with all infra in scope. ─────────────────────
  // S-44: worktree graphs follow the worktree lifecycle. `codeGraphBuilt` is built
  // later in this function; the hooks only run once the app is up.
  const gitBuilt = buildGitFeature({
    config,
    worktreeHooks: {
      // The copy runs in a worker; registering synchronously lets a same-tick remove wait for it.
      onCreated: ({ baseProject, worktreePath }) => {
        codeGraphBuilt.seedWorktreeGraph({ baseProject, worktreePath }).catch((err: unknown) => console.warn('[code-graph] worktree seed failed:', err));
      },
      onRemoved: ({ worktreePath }) => {
        codeGraphBuilt.dropWorktreeGraph(worktreePath).catch((err: unknown) => console.warn('[code-graph] worktree drop failed:', err));
      },
    },
  });

  // S-53: one answer to "which agent runs here" for runs, Telegram, the queue,
  // auto-continue, handoff and kit detection. `cliAdapters` is built below; the
  // lookups are lazy so ordering doesn't matter (nothing runs before bootstrap ends).
  const sessionAgents = new SessionAgentIndex({ sessions: sessionStore });
  const effectiveAgent = createEffectiveAgentResolver({
    config,
    registry,
    agents: { get: (id) => cliAdapters.exports.registry.get(id) },
    sessionAgentId: (projectPath, sessionId) => sessionAgents.get(projectPath, sessionId),
  });
  // Pane records are keyed by a session UUID whose base project main can't
  // resolve: those fall back to the global agent until the session agent lands.
  const agentIdForIdentity = (identity: string): string =>
    sessionStore.isValidSessionId(identity) ? config.get().agentId : effectiveAgent.forRun(identity).agentId;
  // S-2 F2.3: background LLM enrichment of the cross-agent handoff brief.
  // The runner's execute() is synchronous, so the summary is precomputed the
  // moment a handoff becomes foreseeable (agent switch / foreign-session
  // switch/adopt) and consumed from this cache with zero added run latency.
  const auxiliaryClientFor = (identity: string): AuxiliaryLLMClient => {
    const agentId = agentIdForIdentity(identity);
    return selectAuxiliaryClient(agentId, process.env, config.get().agentModels[agentId]?.model);
  };
  const handoffSummariser = new HandoffSummariser({
    client: auxiliaryClientFor,
    clientAvailable: (identity) => !(auxiliaryClientFor(identity) instanceof UnavailableAuxiliaryLLMClient),
  });
  const prepareHandoffIfForeign = (
    identity: string,
    sessionId: string,
    messages: unknown[],
    ownerAgentId: string | null,
  ): void => {
    if (!ownerAgentId || ownerAgentId === agentIdForIdentity(identity)) return;
    handoffSummariser.prepare(identity, sessionId, messages);
  };

  // S-30: one mapper per agent, shared by the runner (how to drive it) and
  // cli-adapters (what the renderer may show it can receive).
  const mappers = new StaticMapperRegistry({
    nativeMcp: new NativeConfigMcpDelivery(),
    ensureCodexTrust,
    enterpriseMcpConfigPresent: () => enterpriseMcpConfigPresent(),
    commitCoauthor: () => config.get().commitCoauthor !== false,
  });
  const cliAdapters = buildCliAdaptersFeature({
    effectiveAgent,
    projects: registry,
    state: stateStore,
    sessions: sessionStore,
    sessionAgents,
    describeHarness: (def) => {
      const mapper = mappers.forDef(def);
      return { ...mapper.harnessSupport, isolatesExternalMcp: mapper.isolatesExternalMcp };
    },
    config,
    // After an agent switch, precompute summaries for every PRIMARY-pane
    // session another agent owns. Pane records key by runKey (a session
    // UUID) whose base project main can't resolve here — skipped; their
    // adopt flow already prepares them.
    onAgentSelected: (_agentId, projectPath) => {
      prepareHandoffsAfterAgentChange({
        projectPath,
        entries: () => registry.entries(),
        effectiveAgentId: (p) => effectiveAgent.forRun(p).agentId,
        isPaneKey: (k) => sessionStore.isValidSessionId(k),
        loadMessages: (p, sid) => sessionStore.load(p, sid)?.messages ?? null,
        prepare: (identity, sid, messages) => handoffSummariser.prepare(identity, sid, messages),
      });
    },
  });
  // REV-AGENT-CORE-003: prompt-packs feature built before the runner so its
  // registry is available when the runner mints its dependencies.
  const promptPacksBuilt = buildPromptPacksFeature({ deviaDir: () => config.deviaDir() });
  // #270: built before MCP + skills so its create use case can be
  // injected into each destructive use case (snapshot before write).
  const snapshotFeature = buildSnapshotFeature({ deviaDir: () => config.deviaDir() });

  // REV-AGENT-CORE-004 + #272: MCP feature. Built early so its
  // registry can inject `--mcp-config` into Claude's argv when servers
  // are enabled, and so it can consume the snapshot capturer for the
  // install/remove flows.
  const mcpBuilt = buildMcpFeature({
    deviaDir: () => config.deviaDir(),
    resolveProject: (projectPath) => resolveInsideWorkspace(config, projectPath).abs,
    snapshot: snapshotFeature.create,
    audit: auditLog,
  });
  // S-3 T-50: one-shot migration of MCP entries Devia wrote to the
  // wrong path in earlier versions. Moves Devia-managed entries to
  // their correct location (~/.claude.json for Claude global,
  // <project>/opencode.json for OpenCode project,
  // ~/.copilot/mcp-config.json for Copilot global), preserving every
  // hand-edited entry the user added. Best-effort, idempotent.
  try {
    const last = config.get().lastProjectPath;
    const migration = migrateLegacyMcpPaths({
      home: os.homedir(),
      ...(last ? { lastProjectPath: last } : {}),
    });
    if (migration.movedEntries.length > 0) {
      const total = migration.movedEntries.reduce((n, e) => n + e.ids.length, 0);
      console.log(`[mcp:migration] relocated ${total} legacy entr${total === 1 ? 'y' : 'ies'}`);
    }
  } catch (err) {
    console.warn('[mcp:migration] skipped:', (err as Error).message);
  }
  // The queue feature is built before the runner so the runner can
  // attach its dispatcher inside `register()`. The queue's own
  // disk-loaded state is already in memory by the time the runner asks
  // `shouldEnqueue` on the first incoming instruction.
  const queueBuilt = buildQueueFeature({ config, registry });

  // #269: built before the array so we can pass its reader instance
  // (typed as the SkillListReader port) into buildSkillRegistryFeature.
  const subAgentReader = new SubAgentReader();
  const skillsFeature = buildSkillsFeature({
    config,
    snapshot: snapshotFeature.create,
    audit: auditLog,
  });

  // E-DSK-12: built before the array so its purger can be injected into
  // the workspace trash use case (clean SDD cache when a project is
  // deleted) without breaking feature isolation.
  const sddBuilt = buildSddFeature({ config, translate: translator.t });

  // S-1: Devia internal memory + engram integration. Built before the array
  // so its `memoryMcpServer` callback can be handed to the Claude runner
  // (Phase 3b) the same way `sddBuilt.kanbanMcpServer` is.
  const memoryBuilt = buildMemoryFeature({ config });

  // S-44: Code Graph (project knowledge graph). Built before the array so its
  // `codeGraphMcpServer` callback can be handed to the runner like memory's.
  const codeGraphBuilt = buildCodeGraphFeature({ config });
  // S-50: user MCP servers set to code mode sit behind a per-run gateway.
  const codeModeBuilt = buildCodeModeFeature({ config });

  // S-39: bundled methodology kits (Devia Method). The packaged app carries them
  // in `<resources>/kits` (outside the asar: they hold executable scripts); in
  // development they are read from the repository's `resources/kits`.
  const starterKitsBuilt = buildStarterKitsFeature({
    config,
    effectiveAgentId: (projectPath) => effectiveAgent.forRun(projectPath ?? '').agentId,
    bundledKitsDir: () =>
      app.isPackaged ? path.join(process.resourcesPath, 'kits') : path.resolve(__dirname, '..', '..', '..', '..', 'resources', 'kits'),
  });

  // S-24: interactive questions as a Devia MCP tool. Stateless, so it is built
  // here only to hand its per-run callbacks to the Claude runner.
  const uiToolsBuilt = buildUiToolsFeature({ deviaDir: () => config.deviaDir() });

  // E-DSK-13 Fase D: context-recovery tracker. Records when an agent compacts
  // its context mid-run so the runner re-injects Devia's memory on the next run.
  const contextRecoveryBuilt = buildContextRecoveryFeature();

  // E-DSK-14: Telegram remote control. The command router drives instructions
  // through the run gateway (origin 'remote'), so they run in the active
  // project, are mirrored in the app, and the agent's reply streams back to the
  // chat. The active project defaults to the app's last-open project.
  const remoteProjectLister = new ListProjectsUseCase({
    scanner: new FsWorkspaceScanner(config, tech),
    tech,
    projects: registry,
  });
  // S-44 (T-887): the graph is for agents, so it must stay fresh with the UI
  // closed. After boot, watch every project that already has a graph.
  setTimeout(() => {
    try {
      codeGraphBuilt.keepWatching(remoteProjectLister.execute('').map((p) => p.path));
    } catch (err) {
      console.warn('[code-graph] boot watchers not started:', err instanceof Error ? err.message : String(err));
    }
  }, 3000).unref();
  const remoteShellRunner = createShellRunner(config);
  const commandRouter = createCommandRouter({
      translator,
      gateway: runGateway,
      runModes,
      activeProject: new ConfigActiveProjectStore(config),
      ports: {
        listProjects: (subpath) =>
          remoteProjectLister
            .execute(subpath ?? '')
            .map((p) => ({ path: p.path, name: p.name, runnable: p.tech !== 'folder' })),
        isRunnable: (p) => tech.detect(p) !== 'folder',
        saveAttachment: (payload) => attachments.save(payload).path,
        isRunning: (project) => registry.isRunning(project),
        // S-56: the workers of a controller, as the chat lists and cancels them.
        workers: {
          list: (project) =>
            crossAgent.registry.list(project).filter((w) => w.state === 'queued' || w.state === 'running'),
          cancel: (workerId) => crossAgent.registry.cancel(workerId),
          cancelAll: (project) => crossAgent.registry.cancelParent(project),
        },
        agentLabel: (project) => {
          const c = config.get();
          const agentId = project ? effectiveAgent.forRun(project).agentId : c.agentId;
          const model = c.agentModels[agentId]?.model;
          return model ? `${agentId} (${model})` : agentId;
        },
        // /status: active project's branch + working-tree state.
        gitInfo: (project) => gitBuilt.exports.inspector.info(project),
        // /status: active session's context-usage + cost rollup (S-7). Reads
        // the persisted rollup; backfills best-effort from messages if absent.
        sessionStats: (project) => {
          const rec = registry.find(project);
          if (!rec?.activeSessionId) return null;
          const session = sessionStore.load(project, rec.activeSessionId);
          if (!session) return null;
          if (session.stats) return session.stats;
          return session.messages.length > 0
            ? buildSessionStats({
                messages: session.messages as StatsSourceMessage[],
                fallbackAgentId: 'unknown',
                now: session.updatedAt,
              })
            : null;
        },
        // /sync: same action as the footer button — checkout default + pull.
        syncGit: (project) => gitBuilt.exports.syncer.sync(project),
        allowShell: () => config.get().remoteControl.allowShell,
        runShell: (project, command) => remoteShellRunner.run(project, command),
      },
      // Desktop → chat mirror: push runs started from the app to Telegram when
      // enabled. `telegramBuilt.controller` resolves lazily at call time (after
      // the feature registers), so the forward reference is safe.
      pushChat: (text) => telegramBuilt.controller.push(text),
      // S-81: a card whose run had ended was answered in the chat: the desktop closes its copy.
      onOrphanAnswered: (project, callId, answer) => send('card:answered', { project, callId, by: 'remote', answer }),
      // S-32: a mirrored run's files go to the chat too; every upload is audited.
      pushChatFile: (file) => telegramBuilt.controller.pushFile(file),
      pushChatFiles: (files) => telegramBuilt.controller.pushFiles(files),
      onFileOutcome: (ctx, file, outcome) =>
        auditSendFile(
          auditLog,
          {
            agentId: ctx.agentId ?? agentIdForIdentity(ctx.project),
            project: ctx.project,
            ...(ctx.runId !== undefined && { runId: ctx.runId }),
          },
          outcome,
          file,
        ),
      mirrorDesktop: () => config.get().remoteControl.mirrorDesktop === true,
      // Telegram `/use <proyecto>` → the renderer switches to that project.
      onActiveProjectChange: (project) => send('remoteControl:select-project', { project }),
      // S-76: blocking cards of a Telegram run are drawn as inline buttons.
      cards: {
        send: (text, keyboard) => telegramBuilt.controller.sendCard(text, keyboard),
        edit: (messageId, text, keyboard) => telegramBuilt.controller.editCard(messageId, text, keyboard),
      },
      // S-80: an expired Claude login is renewed from the chat, through the same service as the desktop dialog.
      claudeLogin,
  });
  const telegramBuilt = buildTelegramControllerFeature({
    translator,
    config,
    onMessage: commandRouter,
    onCallback: (cb) => commandRouter.handleCallback(cb),
  });
  configChanges.subscribe(() => telegramBuilt.controller.refreshLanguage());

  // S-56: workers of other agents for the Devia Method loop. Off by default (config);
  // `execute()` offers `devia_spawn_agent` only when it is on and 2+ agents are usable.
  const crossAgent = buildCrossAgentFeature({
    config,
    registry,
    agents: { get: (id) => cliAdapters.exports.registry.get(id) },
    cliBlockSupport: () => cliAdapters.exports.registry.all()
      .filter((def) => mappers.forDef(def).canBlockCliOwnContext)
      .map((def) => def.id),
    state: stateStore,
    effective: effectiveAgent,
    detector: cliAdapters.exports.detector,
    gateway: runGateway,
    stopRun: (runKey) => runGateway.stop(runKey),
    git: createGitRunner(),
    // A worker starts from the controller's HEAD, not from the configured base ref.
    ensureWorktree: (ref, baseRef) => ensureWorktreeSync(ref, undefined, baseRef),
    projectDir: (project, workspaceRoot) => {
      const resolved = resolveAndValidateCwd(project, workspaceRoot);
      return resolved.ok ? resolved.resolvedPath : null;
    },
    // S-69: dual review writes its receipt on the task through the use case the UI watches.
    reviewReceipts: sddBuilt.reviewReceipts,
  });
  // S-70: suggests a clean cut at the kanban's natural boundaries. `sdd` reports every task that
  // becomes done; the context comes from the persisted stats of the project's active session.
  const checkpointGit = createGitRunner();
  const checkpoint = buildCheckpointFeature({
    config,
    context: {
      contextPercent: (project) => {
        const record = registry.find(project);
        if (!record?.activeSessionId) return null;
        return contextPercentOf(sessionStore.load(project, record.activeSessionId)?.stats);
      },
      branchAndHead: (projectAbs) => {
        const branch = checkpointGit.run(projectAbs, ['rev-parse', '--abbrev-ref', 'HEAD']);
        const head = checkpointGit.run(projectAbs, ['rev-parse', 'HEAD']);
        return {
          ...(branch.ok && branch.stdout.length > 0 && { branch: branch.stdout }),
          ...(head.ok && head.stdout.length > 0 && { head: head.stdout }),
        };
      },
    },
    memory: { save: (projectAbs, brief) => memoryBuilt.saveCheckpoint(projectAbs, brief) },
    gateway: runGateway,
  });
  sddBuilt.bindBoardTransitionSink(checkpoint.sink);
  // S-71: judges each tool call of every agent; the runner asks it at its single tool_use point.
  const guards = buildGuardsFeature({ config, audit: auditLog, gateway: runGateway });
  void crossAgent.refreshAgents();
  setInterval(() => void crossAgent.refreshAgents(), 60_000).unref();

  // S-86: scheduled and recurring AI runs. Drives the same runner as the chat
  // (through the run gateway) and the kanban (through the sdd board access). Built
  // before the array so the workspace can tell it about moved/trashed projects.
  const routineGit = createCliRoutineGit({
    coauthor: () => config.get().commitCoauthor !== false,
    removeWorktree: (project, sessionId, branch) => {
      gitBuilt.exports.cleanupSessionWorktree(project, sessionId, branch);
    },
  });
  const routinesBuilt = buildRoutinesFeature({
    deviaDir: () => config.deviaDir(),
    board: sddBuilt.boardAccess,
    gateway: {
      submit: (project, text, opts) => runGateway.submit(project, text, opts),
      stop: (runKey) => runGateway.stop(runKey),
      subscribe: (listener) => runGateway.subscribe(listener),
      // A routine run keeps a registry record under its own key while it lives; drop it at the end.
      release: (runKey) => {
        registry.delete(runKey);
        stateStore.save();
      },
    },
    sessions: {
      newSessionId: () => sessionStore.newSessionId(),
      register: (project, sessionId, routine) => {
        const now = Date.now();
        sessionStore.save(project, { id: sessionId, project, createdAt: now, updatedAt: now, messages: [], routine });
      },
    },
    worktrees: createRoutineWorktrees({
      deviaDir: () => config.deviaDir(),
      resolveBase: (project) => {
        try {
          return resolveInsideWorkspace(config, project).abs;
        } catch {
          return null;
        }
      },
      ensure: (ref) => gitBuilt.exports.ensureSessionWorktree(ref),
      cleanup: (project, sessionId, branch) => gitBuilt.exports.cleanupSessionWorktree(project, sessionId, branch),
      git: createGitRunner(),
      commitAll: (worktree, message) => routineGit.commitAll(worktree, message),
    }),
    git: routineGit,
    validateProject: (project) => {
      try {
        return fs.existsSync(resolveInsideWorkspace(config, project).abs);
      } catch {
        return false;
      }
    },
    onChange: () => keepAwakeBuilt.refresh(),
  });

  const terminal = buildTerminalFeature({ config });
  // S-103: holds the computer awake for Telegram and routines (or as the user chose).
  const keepAwakeBuilt = buildKeepAwakeFeature({
    config,
    configChanges,
    hasScheduledWork: () => routinesBuilt.hasScheduledWork(),
  });

  const features: Feature[] = [
    // S-25 F3.3: read-only catalog + the confirm grants the settings panel manages.
    uiToolsBuilt.feature,
    // Core: always required, never gated.
    buildWorkspaceFeature({
      translate: translator.t,
      config, tech,
      projects: registry, sessions: sessionStore, pinned: pinnedStore, state: stateStore,
      sddPurger: sddBuilt.purger,
      routines: routinesBuilt.lifecycle,
      projectData: {
        moved: (from, to) => {
          const { workspaceRoot } = config.get();
          if (!workspaceRoot) return;
          relocateProjectData(config.deviaDir(), workspaceRoot, from, to,
            [projectKey, KanbanStore.keyForPath, MemoryStore.keyForPath]);
          sddBuilt.forgetCaches();
          memoryBuilt.forgetCaches();
        },
      },
      releaseProject: (rel) => terminal.release(rel),
      configChanges,
    }),
    cliAdapters.feature,
    crossAgent.feature,
    checkpoint.feature,
    guards.feature,
    promptPacksBuilt.feature,
    mcpBuilt.feature,
    queueBuilt.feature,
    buildClaudeRunnerFeature({
      mappers,
      probeLocalModels: probeLocalServer,
      probeLoadedContext,
      config,
      translate: translator.t,
      effectiveAgent,
      sessions: sessionStore, state: stateStore,
      attachments, outbox, tech, registry,
      agents: cliAdapters.exports.registry,
      launcher: cliAdapters.exports.launcher,
      queue: queueBuilt.service,
      auditLog,
      toolGuard: guards.service,
      gitInspector: gitBuilt.exports.inspector,
      ensureSessionWorktree: gitBuilt.exports.ensureSessionWorktree,
      promptPacks: promptPacksBuilt.registry,
      mcpServers: mcpBuilt.registry,
      kanbanMcpServer: sddBuilt.kanbanMcpServer,
      // S-1: Devia internal memory server. How it — like kanban and ui —
      // reaches each agent is that agent's mapper's job (S-30).
      memoryMcpServer: memoryBuilt.memoryMcpServer,
      // S-44: the code-graph server, only for a checkout with a graph the user
      // lets agents use. Delivered by each agent's mapper, like memory.
      codeGraphMcpServer: codeGraphBuilt.codeGraphMcpServer,
      codeGraphProtocol,
      codeMode: codeModeBuilt.codeMode,
      codeModeProtocol: codeModeBuilt.codeModeProtocol,
      // S-24: `devia_ask_user` — the question card, now a Devia MCP tool.
      // Keyed by the per-run rendezvous dir, not by project.
      // S-25 F2.6: `devia_notify` reaches the chat relay too. Lazy like
      // `pushChat` below — the controller resolves after its feature registers.
      notifyRemote: (text) => { void telegramBuilt.controller.push(text); },
      configChanges,
      isConfirmationGranted: (projectAbs, action) =>
        uiToolsBuilt.confirmations.isGranted(projectAbs, action),
      grantConfirmation: (projectAbs, action, agentId) =>
        uiToolsBuilt.confirmations.grant(projectAbs, action, agentId),
      uiMcpServer: uiToolsBuilt.uiMcpServer,
      // S-30 T-356: skills + sub-agents travel with every run, to any agent.
      starterKits: starterKitsBuilt.port,
      harnessCatalog: createHarnessCatalog({
        skills: skillsFeature.reader,
        subagents: (projectAbs) => subAgentReader.list(projectAbs),
      }),
      // E-DSK-13 phase A: recent project memory for system-prompt pre-injection.
      memoryContext: memoryBuilt.memoryContext,
      // E-DSK-13 phase C: passive capture sinks (user prompt + auto summary).
      saveMemoryPrompt: memoryBuilt.saveMemoryPrompt,
      saveMemorySummary: memoryBuilt.saveMemorySummary,
      // S-2 F2.2: cross-agent handoff record (non-auto, standalone entry).
      saveMemoryHandoff: memoryBuilt.saveMemoryHandoff,
      // S-2 F2.3: pre-computed LLM summary (null = deterministic brief).
      handoffSummary: (identity, sessionId) => handoffSummariser.consume(identity, sessionId),
      // S-2 F3.4: rich summary the previous agent recorded on request.
      recentHandoffSummary: memoryBuilt.recentHandoffSummary,
      // S-2 F3.1: forward the handoff to the renderer (emitted before
      // process:start so the divider lands ahead of the run's stream).
      onSessionHandoff: (e) => send('session:handoff', e),
      // E-DSK-13 #313: per-agent memory-tool capability (gates the protocol).
      // E-DSK-13 #322: detect third-party memory MCPs for a coexistence warning.
      detectExternalMemory: memoryBuilt.detectExternalMemory,
      // E-DSK-13 Fase D: re-inject memory after the agent compacts its context.
      markContextCompacted: contextRecoveryBuilt.markContextCompacted,
      consumeMemoryReinjection: contextRecoveryBuilt.consumeMemoryReinjection,
      // E-DSK-14: bind the queue-aware submit + republish run events so the
      // Telegram controller can drive and mirror runs.
      runGateway,
      spawnWorker: crossAgent.spawnWorker,
      assignAgents: {
        prepare: (project, input) => crossAgent.assignAgents.prepare(project, input),
        finish: (project, question, text) => crossAgent.assignAgents.finish(project, question, text),
      },
      usableAgentCount: crossAgent.usableAgentCount,
      workerContextOf: crossAgent.workerContextOf,
      reviewDual: crossAgent.reviewDual,
      // S-96: agents manage routines through the same handlers as the panel.
      routinesTool: (call, ctx) => routinesBuilt.agentRoutines.call(call as AgentRoutinesCall, ctx),
      dualReviewMode: crossAgent.dualReviewModeOf,
      cancelWorkers: crossAgent.cancelWorkers,
      // A reset session starts over in plan mode.
      onSessionReset: (project) => runModes.reset(project),
      // S-32: `devia_send_file` is only offered while the relay is connected.
      // The controller resolves lazily (after its feature registers).
      remoteRelayConnected: () => {
        try {
          return telegramBuilt.controller.getStatus().state === 'connected';
        } catch {
          return false;
        }
      },
      isLiveSessionWorktree: gitBuilt.exports.isLiveSessionWorktree,
      projectDirExists: (abs) => fs.existsSync(abs),
    }),
    buildSessionsFeature({
      registry,
      sessions: sessionStore,
      state: stateStore,
      sessionAgents,
      prune: new PruneSessionsUseCase({
        store: sessionStore,
        days: () => loadRetentionDays(config.configPath()),
        protectedIds: () => activeAtStartup,
        isInUse: (id) => registry.isRunning(id) || [...registry.values()].some((r) => r.activeSessionId === id),
      }),
      // S-2 F0.4: a switch with parked items would dispatch them into the
      // newly chosen session — sessions consults the queue through this port.
      queue: { pendingCount: (identity) => queueBuilt.service.view(identity).items.length },
      // S-2 F2.3: precompute the handoff summary when a foreign-owned session
      // is loaded (switch/adopt) while a different agent is active.
      prepareHandoff: prepareHandoffIfForeign,
      // S-3 F2.2: adopt recovery chain — validate/recreate session worktrees.
      worktrees: {
        isLive: gitBuilt.exports.isLiveSessionWorktree,
        recreate: gitBuilt.exports.reattachSessionWorktree,
        cleanup: gitBuilt.exports.discardSessionWorktree,
      },
    }),
    // S-20 (generalises S-18): import pre-existing CLI-agent sessions into Devia.
    buildSessionImportFeature({ config, sessions: sessionStore }),
    buildStatusFeature({
      registry,
      git: gitBuilt.exports.inspector,
      exists: (name) => {
        try { return fs.existsSync(resolveInsideWorkspace(config, name).abs); } catch { return false; }
      },
    }),
    buildShellFeature({ config }),
    buildAutoUpdateFeature(),
    buildClaudeLoginFeature(claudeLogin),
    buildOutboxFeature(),
    buildAttachmentsFeature(),
    terminal,
    snapshotFeature,
    skillsFeature,
    buildSkillRegistryFeature({ reader: skillsFeature.reader, config }),
    // #275: cross-CLI sub-agent manager. Consumes the SnapshotCapturer
    // port from #270 so install/remove offer the same "Deshacer" flow.
    buildSubAgentsFeature({ config, snapshot: snapshotFeature.create }),
    // E-DSK-12: devia-native SDD — first-contact bootstrap, kanban
    // board, cross-process MCP server, notifications, commit mapping.
    sddBuilt.feature,
    // S-1: Devia internal memory + engram integration.
    memoryBuilt.feature,
    // S-44: Code Graph.
    codeGraphBuilt.feature,
    // S-116: oversized agent instructions warning (graph panel).
    buildAgentInstructionsFeature({ config, hasGraph: codeGraphBuilt.hasGraph }),
    // S-39: bundled starter kits (Devia Method).
    starterKitsBuilt.feature,

    // Modules: candidates for license gating later.
    gitBuilt.feature,
    buildProjectTreeFeature({ config }).feature,
    buildFileEditorFeature({ config }).feature,
    buildComposeFeature({ config }),
    buildCloneFeature({ config }),
    buildVoiceFeature(),
    buildPinnedProjectsFeature({ registry, state: stateStore, tech, store: pinnedStore }),
    // S-86: scheduled and recurring AI runs (built above the array).
    routinesBuilt.feature,
    keepAwakeBuilt.feature,
    buildLocalModelsFeature(),
    // E-DSK-14: Telegram remote control.
    telegramBuilt.feature,
  ];

  // Bridge-level constants exposed without a dedicated feature — the saas
  // baseUrl is a baked-at-boot string the renderer reads through the bridge
  // (ticket #251). Lives here because there's no other state to wire around
  // it and a full feature would be ceremonial.
  ctx.ipc.handle(IPC.saasBaseUrl, () => DEVIA_SAAS_URL);

  // The running app version (synced to the release tag at build time). Read by
  // the statusbar so the footer matches the published/downloads-page version.
  ctx.ipc.handle(IPC.appVersion, () => app.getVersion());

  // ── Phase 4: hydrate persisted state, then register IPC handlers. ────────
  activeAtStartup = rememberActiveSessions(
    path.join(config.deviaDir(), 'state.json'),
    path.join(config.deviaDir(), 'retention-active-sessions.json'),
  );
  stateStore.load();
  // Put each project back in the run mode its active session was left in.
  seedRunModes(registry, sessionStore, runModes);
  for (const feature of features) feature.register(ctx);

  // Housekeeping: evict raw CLI logs (T-76) older than the retention window.
  // Fire-and-forget — purge errors are swallowed inside the helper.
  purgeOldRawLogs();

  return { features, ctx, translate: translator.t };
}

export function beforeQuit(installed: readonly Feature[]): void {
  for (const feature of installed) {
    // One feature failing to clean up must not leave the others' processes running.
    try {
      feature.onBeforeQuit?.();
    } catch (err) {
      console.error(`[feature:${feature.id}] onBeforeQuit failed:`, err);
    }
  }
}
