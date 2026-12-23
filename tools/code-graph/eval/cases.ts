/**
 * S-98 battery A/B as deterministic engine cases (S-44 T-908). `expected` is copied from
 * the frozen ground truth (kanban T-901 comments for A, T-904 for B) at rev 9854e20,
 * abbreviated paths expanded to repo-root paths.
 */
export type EvalTool = 'search' | 'callers' | 'callees' | 'impact' | 'affected' | 'files' | 'importers' | 'text' | 'exports';

export interface EvalCase {
  qid: string;
  category: 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7' | 'C8' | 'B';
  tool: EvalTool;
  args: Record<string, unknown>;
  /** Files, or base symbol names when `scoreBy === 'symbol'`. */
  expected: string[];
  scoreBy: 'file' | 'symbol';
  /** CG-M* task that must fix it; until then the case MUST keep failing. */
  knownFailing?: string;
  /** The tool this case needs does not exist yet: listed but not run. */
  skip?: boolean;
}

const F = 'src/main/features/';
const under = (base: string, ...names: string[]): string[] => names.map((n) => base + n);

const sym = (qid: string, category: EvalCase['category'], tool: EvalTool, args: Record<string, unknown>, expected: string[], extra: Partial<EvalCase> = {}): EvalCase =>
  ({ qid, category, tool, args, expected, scoreBy: 'file', ...extra });

export const EVAL_CASES: EvalCase[] = [
  // C1 — locate definitions
  sym('C1-1', 'C1', 'search', { query: 'CodeGraphMcpInjector' }, [F + 'code-graph/mcp-server/code-graph-mcp-injector.ts', F + 'code-graph/index.ts']),
  sym('C1-2', 'C1', 'search', { query: 'normalizePlanApproveInput' }, ['src/shared/domain/ui-tools.ts']),
  sym('C1-3', 'C1', 'search', { query: 'formatBytes', kinds: ['function'] }, ['src/shared/domain/attachment.ts', 'src/main/shared/outbound-file-guard.ts']),
  sym('C1-4', 'C1', 'search', { query: 'McpToolDef', kinds: ['interface'] }, [F + 'memory/mcp-server/memory-tools.ts', F + 'code-graph/mcp-server/graph-tools.ts', F + 'sdd/mcp-server/kanban-tools.ts']),
  sym('C1-5', 'C1', 'search', { query: 'CODE_GRAPH_SERVER_ID', kinds: ['constant', 'variable'] }, under(F, 'code-graph/mcp-server/code-graph-mcp-injector.ts', 'agents/shared/native-config-mcp.ts', 'claude-runner/application/run-instruction.use-case.ts', 'cli-adapters/infrastructure/defs/gemini.ts')),

  // C2 — callers / callees
  sym('C2-1', 'C2', 'callers', { symbol: 'src/main/shared/workspace-paths.ts#validateLeafName' }, under(F, 'workspace/application/new-folder.use-case.ts', 'workspace/application/new-project.use-case.ts', 'workspace/application/rename-folder.use-case.ts')),
  sym('C2-2', 'C2', 'callers', { symbol: 'src/main/shared/project-key.ts#projectKey' }, under(F, 'code-graph/infrastructure/code-graph-store.ts', 'ui-tools/infrastructure/confirmation-store.ts', 'sessions/infrastructure/fs-session-store.ts', 'git/domain/worktree-paths.ts')),
  sym('C2-3', 'C2', 'callers', { symbol: 'src/main/shared/workspace-paths.ts#isPathContained' }, under(F, 'claude-runner/application/run-instruction.use-case.ts', 'security/workspace-boundary.ts', 'code-graph/mcp-server/graph-tools.ts', 'code-graph/engine/graph/source-reader.ts', 'cli-adapters/infrastructure/resolve-cwd.ts', 'session-import/application/import-sessions.use-case.ts', 'session-import/application/scan-sessions.use-case.ts', 'file-editor/infrastructure/fs-file-editor.ts', 'git/index.ts')),
  {
    qid: 'C2-4', category: 'C2', tool: 'callees', args: { symbol: 'RenameFolderUseCase.execute' }, scoreBy: 'symbol',
    expected: ['validateLeafName', 'resolveInsideWorkspace', 'findRunningDescendants', 'exists', 'rename', 'renamePrefix', 'projectMoved', 'save'],
  },
  sym('C2-5', 'C2', 'callers', { symbol: 'SnapshotCapturer.execute' }, under(F, 'sub-agents/application/install-sub-agent.use-case.ts', 'sub-agents/application/remove-sub-agent.use-case.ts', 'mcp/application/install-mcp.use-case.ts', 'mcp/application/remove-mcp.use-case.ts', 'skills/infrastructure/skill-installer.ts')),

  // C3 — impact of a signature change (production + tests)
  sym('C3-1', 'C3', 'impact', { symbol: 'src/shared/domain/guard-file.ts#parseGuardFile' }, ['src/shared/domain/guard-file.ts', 'src/shared/domain/guard-file.test.ts', F + 'guards/infrastructure/fs-guard-rules.ts']),
  sym('C3-2', 'C3', 'impact', { symbol: 'QueueService.attachDispatcher' }, under(F, 'queue/application/queue-service.ts', 'claude-runner/ipc/claude.ipc.ts', 'claude-runner/ipc/claude.ipc.test.ts', 'queue/application/queue-service.test.ts')),
  sym('C3-3', 'C3', 'impact', { symbol: 'src/shared/domain/path-display.ts#toRelativePath' }, ['src/shared/domain/path-display.ts', 'src/shared/domain/conversation-replay.ts', 'src/shared/domain/handoff.ts', 'src/renderer/app/features/chat/chat-panel/components/diff-viewer/diff-viewer.component.ts', F + 'claude-runner/application/path-display.test.ts']),
  sym('C3-4', 'C3', 'impact', { symbol: 'CheckpointSettings.thresholdPercent' }, [
    'src/shared/domain/checkpoint.ts', 'src/shared/domain/checkpoint.test.ts', F + 'checkpoint/index.test.ts', F + 'checkpoint/application/checkpoint.service.test.ts', F + 'workspace/infrastructure/fs-config-repository.checkpoint.test.ts',
    'src/renderer/app/features/settings/settings-modal/components/settings-execution-section/settings-execution-section.utils.ts',
    'src/renderer/app/features/settings/settings-modal/components/settings-execution-section/settings-execution-section.utils.spec.ts',
    'src/renderer/app/features/settings/settings-modal/components/settings-execution-section/settings-execution-section.component.html',
  ]), // 0.67: the 4 misses are untyped literals (`as never`, patch objects): no declared type, no edge by design
  sym('C3-5', 'C3', 'impact', { symbol: 'SessionStore.collectAllStats' }, [
    'src/main/shared/ports/session-store.port.ts', F + 'sessions/infrastructure/fs-session-store.ts', F + 'sessions/infrastructure/fs-session-store.test.ts',
    F + 'sessions/application/aggregate-stats.use-case.ts', F + 'sessions/application/session-stats.use-cases.test.ts', F + 'sessions/application/save-chat.use-case.test.ts',
    F + 'sessions/application/switch-session.use-case.test.ts', F + 'sessions/application/load-chats.use-case.test.ts', F + 'session-import/session-import.test.ts',
    F + 'claude-runner/application/run-instruction.use-case.test.ts', 'tools/agent-e2e/headless.cjs',
  ], { knownFailing: 'CG-M10 audit: untyped CommonJS literal (headless.cjs), below the 5-file threshold' }),

  // C4 — tests to run (affected, 2 hops)
  sym('C4-1', 'C4', 'affected', { files: ['src/main/shared/config-change-bus.ts'] }, ['src/main/shared/config-change-bus.test.ts', F + 'claude-runner/ipc/claude.ipc.test.ts']),
  sym('C4-2', 'C4', 'affected', { files: ['src/shared/domain/agent-provider.ts'] }, [F + 'claude-runner/application/run-service-impl.test.ts', F + 'cli-adapters/domain/provider-registry.test.ts']),
  sym('C4-3', 'C4', 'affected', { files: [F + 'agents/shared/json-lines.ts'] }, under(F, 'agents/shared/json-lines.test.ts', 'agents/pi/rpc-driver.test.ts', 'agents/pi/rpc-driver.golden.test.ts', 'code-graph-server-id.test.ts')),
  sym('C4-4', 'C4', 'affected', { files: [F + 'claude-runner/application/error-context.ts'] }, under(F, 'claude-runner/application/error-context.test.ts', 'claude-runner/application/run-instruction.use-case.test.ts', 'claude-runner/application/run-instruction-diff.test.ts', 'claude-runner/ipc/claude.ipc.test.ts', 'code-graph-server-id.test.ts')),
  sym('C4-5', 'C4', 'affected', { files: ['src/main/shared/run-gateway.ts'] }, [
    ...['run-gateway', 'agent-transcript-logger', 'run-completion', 'outbound-file-gate'].map((n) => `src/main/shared/${n}.test.ts`),
    ...under(F, 'checkpoint/index.test.ts', 'claude-runner/application/run-instruction.use-case.test.ts', 'claude-runner/application/run-instruction-diff.test.ts', 'claude-runner/ipc/claude.ipc.test.ts', 'code-graph-server-id.test.ts',
      'cross-agent/application/review-dual.use-case.test.ts', 'cross-agent/application/spawn-worker.use-case.test.ts', 'cross-agent/index.test.ts', 'guards/index.test.ts',
      'routines/application/routine-runner.test.ts', 'routines/application/routines.integration.test.ts', 'telegram-controller/application/command-router.test.ts', 'telegram-controller/application/telegram-controller.test.ts'),
  ]),

  // C5 — cross-layer string flows (graph_text, CG-M3a)
  sym('C5-1', 'C5', 'text', { query: 'session-import:scan|sessionImportScan|scanSessionImport', regex: true }, [
    'src/shared/contracts/ipc-channels.ts', 'src/shared/contracts/devia-bridge.ts', 'src/main/shell/preload.ts', F + 'session-import/ipc/session-import.ipc.ts',
    'src/renderer/app/core/services/electron-api.service.ts', 'src/renderer/app/app.component.ts', 'src/renderer/app/features/session-import/session-import-modal.component.ts',
  ]),
  sym('C5-2', 'C5', 'text', { query: 'bases:read-json|basesReadJson|readBasesJson|ReadBasesJsonUseCase', regex: true }, [
    'src/shared/contracts/ipc-channels.ts', 'src/shared/contracts/devia-bridge.ts', 'src/main/shell/preload.ts', F + 'workspace/ipc/workspace.ipc.ts', F + 'workspace/index.ts',
    F + 'workspace/application/read-bases-json.use-case.ts', 'src/renderer/app/core/services/electron-api.service.ts', 'src/renderer/app/features/settings/bases-editor-modal/bases-editor-modal.component.ts',
  ]),
  sym('C5-3', 'C5', 'text', { query: 'autoresume:cancelled|AutoResumeCancelledEvent|onAutoResumeCancelled', regex: true }, [
    F + 'claude-runner/ipc/claude.ipc.ts', 'src/shared/contracts/events.ts', 'src/shared/contracts/devia-bridge.ts', 'src/main/shell/preload.ts', 'src/renderer/types/devia.d.ts',
    'src/renderer/app/core/services/electron-api.service.ts', 'src/renderer/app/core/services/app-state.service.ts',
  ]),
  sym('C5-4', 'C5', 'text', { query: 'BasesStore' }, under(F, 'workspace/domain/ports.ts', 'workspace/infrastructure/fs-bases-store.ts', 'workspace/application/list-bases.use-case.ts', 'workspace/application/new-from-base.use-case.ts', 'workspace/application/read-bases-json.use-case.ts', 'workspace/application/write-bases-json.use-case.ts', 'workspace/index.ts')),
  sym('C5-5', 'C5', 'text', { query: 'routines:run-started|routinesRunStarted|onRunStarted|onRoutineRunStarted|RoutineRunStartedEvent|RoutineRunStartedPayload', regex: true }, [
    F + 'routines/application/routine-runner.ts', F + 'routines/index.ts', F + 'routines/ipc/routines.ipc.ts', 'src/main/shell/preload.ts', 'src/shared/domain/routine.ts',
    'src/shared/contracts/events.ts', 'src/shared/contracts/devia-bridge.ts', 'src/shared/contracts/ipc-channels.ts', 'src/renderer/app/core/services/electron-api.service.ts',
    'src/renderer/app/features/routines/services/routine-runs.service.ts',
  ]),

  // C6 — structure
  sym('C6-1', 'C6', 'files', { path: F + 'snapshot', excludeTests: true }, under(F + 'snapshot/', 'index.ts', 'ipc/snapshot.ipc.ts', 'application/snapshot-create.use-case.ts', 'application/snapshot-list.use-case.ts', 'application/snapshot-restore.use-case.ts', 'application/snapshot-retention.use-case.ts', 'infrastructure/snapshot-store.ts')),
  {
    qid: 'C6-2', category: 'C6', tool: 'exports', args: { file: F + 'queue/index.ts' }, scoreBy: 'symbol',
    expected: ['InstructionDispatcher', 'QueueRepository', 'QueueService', 'QueueFeatureDeps', 'QueueFeatureBuilt', 'buildQueueFeature', 'createInstructionDispatcher'],
  },
  sym('C6-3', 'C6', 'importers', { file: 'src/main/shared/config-change-bus.ts', excludeTests: true }, ['src/main/shell/composition-root.ts', ...under(F, 'claude-runner/index.ts', 'claude-runner/ipc/claude.ipc.ts', 'workspace/index.ts', 'workspace/ipc/workspace.ipc.ts')]),
  {
    qid: 'C6-4', category: 'C6', tool: 'exports', args: { file: 'src/main/shared/ui-rendezvous.ts' }, scoreBy: 'symbol',
    expected: ['POLL_INTERVAL_MS', 'DEFAULT_UI_TIMEOUT_MS', 'UI_RENDEZVOUS_ROOT', 'UiRequest', 'UiAnswer', 'safeCallFileName', 'uiRunDir', 'uiRendezvousRootDir', 'requestFilePath', 'answerFilePath', 'isRequestFileName', 'writeJsonAtomic', 'WriteUiRequestInput', 'writeUiRequest', 'writeUiSignal', 'readUiRequest', 'writeUiAnswer', 'writeLegacyUiAnswer', 'readUiAnswer', 'readUiAnswerPayload', 'removeUiCall'],
  },
  sym('C6-5', 'C6', 'importers', { file: 'src/main/shared/workspace-paths.ts', excludeTests: true }, [
    'src/main/shell/composition-root.ts',
    ...under(F, 'claude-runner/application/run-instruction.use-case.ts', 'cli-adapters/infrastructure/resolve-cwd.ts', 'clone/index.ts', 'code-graph/engine/graph/source-reader.ts', 'code-graph/ipc/code-graph.ipc.ts', 'code-graph/mcp-server/graph-tools.ts',
      'file-editor/infrastructure/fs-file-editor.ts', 'git/index.ts', 'git/ipc/git.ipc.ts', 'sdd/index.ts', 'sdd/ipc/sdd.ipc.ts', 'sdd/ipc/verification.ipc.ts', 'security/workspace-boundary.ts',
      'session-import/application/import-sessions.use-case.ts', 'session-import/application/scan-sessions.use-case.ts', 'skills/application/install-skills.use-case.ts', 'skills/application/list-skills.use-case.ts', 'skills/application/remove-skill.use-case.ts',
      'sub-agents/ipc/sub-agents.ipc.ts', 'workspace/application/move-project.use-case.ts', 'workspace/application/new-folder.use-case.ts', 'workspace/application/new-project.use-case.ts', 'workspace/application/rename-folder.use-case.ts', 'workspace/application/trash-project.use-case.ts'),
  ]),

  // C7 — fuzzy search (scored by symbol base name)
  { qid: 'C7-1', category: 'C7', tool: 'search', args: { query: 'compress', kinds: ['function', 'interface'], nameMatches: 'compress', exportedOnly: true, excludeTests: true, limit: 100 }, scoreBy: 'symbol', expected: ['shouldCompress', 'CompressOptions', 'CompressedHistory', 'compress', 'compressIfOverflow'] },
  { qid: 'C7-2', category: 'C7', tool: 'search', args: { query: 'Store', kinds: ['class'], nameMatches: 'Store$', pathPrefix: 'src/renderer', excludeTests: true, limit: 100 }, scoreBy: 'symbol', expected: ['ComposerDraftStore', 'PanesLayoutStore', 'GraphViewStore'] },
  { qid: 'C7-3', category: 'C7', tool: 'search', args: { query: 'Resume', kinds: ['class', 'interface', 'type_alias'], nameMatches: 'Resume', exportedOnly: true, excludeTests: true, limit: 100 }, scoreBy: 'symbol', expected: ['AutoResumeBannerComponent', 'AutoResumeScheduledEvent', 'AutoResumeCancelledEvent', 'AutoResumeCancelReason', 'AutoResumeSchedulerDeps', 'AutoResumeScheduler'] },
  { qid: 'C7-4', category: 'C7', tool: 'search', args: { query: 'Store', kinds: ['class'], nameMatches: 'Store$', pathPrefix: 'src/main', exportedOnly: true, excludeTests: true, limit: 200 }, scoreBy: 'symbol', expected: ['SnapshotStore', 'MemoryStore', 'ConfigActiveProjectStore', 'FsBasesStore', 'CodeGraphStore', 'FsRoutineStore', 'InMemoryChatSessionStore', 'ConfirmationStore', 'InMemoryPinnedStore', 'KanbanStore', 'FsSessionStore', 'FsStateStore', 'NotificationStore', 'RunModeStore'] },

  // C8 — hard cases
  sym('C8-1', 'C8', 'text', { query: 'card:answered' }, ['src/shared/contracts/ipc-channels.ts', 'src/shared/contracts/events.ts', 'src/main/shell/preload.ts', 'src/main/shell/composition-root.ts', F + 'claude-runner/ipc/claude.ipc.ts']),
  sym('C8-2', 'C8', 'impact', { symbol: 'GRAPH_RENDERER_FACTORY', depth: 1 }, under('src/renderer/app/features/code-graph/', 'services/graph-renderer.ts', 'components/graph-canvas/graph-canvas.component.ts', 'components/graph-canvas/graph-canvas.spec.ts', 'code-graph-page.component.spec.ts', 'services/graph-renderer.spec.ts')),
  sym('C8-3', 'C8', 'impact', { symbol: 'CodeGraphActionErrorComponent', depth: 1, pathMatches: '\\.html$' }, under('src/renderer/app/features/code-graph/components/', 'index-progress/index-progress.component.html', 'empty-state/empty-state.component.html', 'graph-toolbar/graph-toolbar.component.html')),
  sym('C8-4', 'C8', 'impact', { symbol: 'ReviewReceiptSink' }, ['src/main/shared/ports/review-receipt.port.ts', 'src/main/shared/ports/index.ts', F + 'cross-agent/index.ts', F + 'cross-agent/application/review-dual.use-case.ts', F + 'sdd/index.ts']),

  // B — real tasks (reference plans in T-904)
  // B1: the last miss is an untyped `as never` stub (no declared type, so no node by design).
  sym('B1', 'B', 'impact', { symbol: 'ProjectRegistry.renamePrefix', depth: 1 }, ['src/main/shared/ports/project-registry.port.ts', F + 'claude-runner/infrastructure/in-memory-project-registry.ts', F + 'workspace/application/move-project.use-case.ts', F + 'workspace/application/rename-folder.use-case.ts', F + 'sessions/application/load-chats.use-case.test.ts', F + 'sessions/application/save-chat.use-case.test.ts', F + 'sessions/application/session-stats.use-cases.test.ts', F + 'workspace/application/routines-lifecycle.use-cases.test.ts']),
  sym('B2', 'B', 'impact', { symbol: 'src/shared/domain/config.ts#DeviaConfig', depth: 1, excludeTests: true }, [
    F + 'claude-runner/application/error-context.ts', F + 'claude-runner/application/run-instruction.use-case.ts', F + 'cli-adapters/domain/runtime-agent-def.ts', F + 'workspace/application/set-config.use-case.ts',
    F + 'workspace/infrastructure/fs-config-repository.ts', F + 'workspace/ipc/workspace.ipc.ts', 'src/main/shared/config-change-bus.ts', 'src/main/shared/ports/config-repository.port.ts',
    'src/renderer/app/core/services/app-state.service.ts', 'src/renderer/types/devia.d.ts', 'src/shared/contracts/devia-bridge.ts', 'src/shared/domain/config.ts', 'src/shared/domain/remote-control.ts',
  ], { knownFailing: 'CG-M8' }),
  sym('B3', 'B', 'text', { query: 'routines:run-now|routinesRunNow|runNow', regex: true }, [
    'src/shared/contracts/ipc-channels.ts', 'src/shared/contracts/devia-bridge.ts', 'src/main/shell/preload.ts', F + 'routines/ipc/routines.ipc.ts', F + 'routines/application/routine-scheduler.ts',
    'src/renderer/app/core/services/electron-api.service.ts', 'src/renderer/app/features/routines/routines-page.component.ts', 'src/renderer/app/features/routines/routines-page.component.html',
    'src/renderer/app/features/routines/services/routines-state.service.ts',
  ]),
  sym('B4', 'B', 'importers', { file: 'src/shared/domain/routine.ts', testsOnly: true }, [
    ...under(F + 'routines/', 'application/agent-routines.test.ts', 'application/due-selection.test.ts', 'application/routine-runner.test.ts', 'application/routine-scheduler.test.ts', 'application/routines.integration.test.ts', 'domain/agent-routine-policy.test.ts', 'infrastructure/fs-routine-store.test.ts', 'ipc/routines.ipc.test.ts'),
    'src/renderer/app/core/services/app-state.routines.spec.ts', 'src/renderer/app/features/routines/routines-page.component.spec.ts', 'src/renderer/app/features/routines/services/routine-runs.service.spec.ts', 'src/renderer/app/features/routines/services/routines-state.service.spec.ts', 'src/shared/domain/routine.test.ts',
  ]),
  sym('B4-direct', 'B', 'affected', { files: ['src/shared/domain/routine.ts'], depth: 1 }, [
    ...under(F + 'routines/', 'application/agent-routines.test.ts', 'application/due-selection.test.ts', 'application/routine-runner.test.ts', 'application/routine-scheduler.test.ts', 'application/routines.integration.test.ts', 'domain/agent-routine-policy.test.ts', 'infrastructure/fs-routine-store.test.ts', 'ipc/routines.ipc.test.ts'),
    'src/renderer/app/core/services/app-state.routines.spec.ts', 'src/renderer/app/features/routines/routines-page.component.spec.ts', 'src/renderer/app/features/routines/services/routine-runs.service.spec.ts', 'src/renderer/app/features/routines/services/routines-state.service.spec.ts', 'src/shared/domain/routine.test.ts',
  ]),
  sym('B5', 'B', 'impact', { symbol: 'RoutineRunsService', depth: 1 }, ['src/renderer/app/app.component.ts', 'src/renderer/app/layout/sidebar/sidebar.component.ts', 'src/renderer/app/layout/sidebar/sidebar.session-guard.spec.ts', 'src/renderer/app/features/routines/services/routine-runs.service.ts', 'src/renderer/app/features/routines/services/routine-runs.service.spec.ts']),
  sym('B6', 'B', 'text', { query: 'gitInfo' }, [
    F + 'git/domain/ports.ts', F + 'git/ipc/git.ipc.ts', F + 'telegram-controller/application/command-router.ts', 'src/main/shell/composition-root.ts', 'src/renderer/app/core/services/app-state.service.ts',
    'src/renderer/app/features/chat/chat-panel/chat-panel.component.ts', 'src/renderer/app/features/chat/panes/chat-panes-container.component.ts', 'src/renderer/app/layout/statusbar/statusbar.component.ts',
    'src/renderer/app/layout/statusbar/statusbar.component.html', 'src/shared/contracts/ipc-channels.ts',
  ]),
];
