import { projectDataDir } from '../../shared/persistence/project-data';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { Feature, FeatureContext } from '../../shared/feature';
import type { BoardTransitionSink, ConfigRepository, ReviewReceiptSink, SddProjectPurger } from '../../shared/ports';
import type { McpServerConfig } from '../../../shared/domain/mcp';
import type { KanbanColumn, KanbanTask } from '../../../shared/domain/kanban';
import type { Translate } from '../../shared/i18n/translator';
import { resolveInsideWorkspace } from '../../shared/workspace-paths';
import { KanbanStore } from './kanban/infrastructure/kanban-store';
import type { KanbanUseCase } from './kanban/application/kanban.use-case';
import { BootstrapDetector } from './bootstrap/bootstrap';
import { NotificationStore } from './notifications/notification-store';
import { KanbanMcpInjector } from './mcp-server/kanban-mcp-injector';
import type { KanbanWatcher } from './watch/kanban-watcher';
import { registerSddIpc } from './ipc/sdd.ipc';
import { registerVerificationIpc } from './ipc/verification.ipc';

/**
 * Devia-native SDD feature (E-DSK-12).
 *
 * Replaces the spec-kit integration with an internal spec-driven
 * workflow whose state lives in devia's per-project cache
 * (`~/.devia-app/projects/<key>/kanban.json`) — never inside the
 * user's repo. Bundles:
 *
 *   - T2 first-contact bootstrap (new vs existing classification)
 *   - T3 spec:prepare / T9 spec:init prompt orchestration
 *   - T4 kanban board read + UI mutations
 *   - T5 cross-process MCP server injection (devia-kanban)
 *   - T6 block model + agent wake events
 *   - T7 notification centre (in-app + OS)
 *   - T10 commit ⇄ task reverse mapping
 *
 * The KanbanUseCase + watcher are created inside `register()` because
 * their hooks emit renderer events through the FeatureContext.
 */
export interface SddDeps {
  config: ConfigRepository;
  translate: Translate;
}

export interface SddFeatureBuilt {
  readonly feature: Feature;
  /** Purges a project's SDD cache on trash (consumed by workspace). */
  readonly purger: SddProjectPurger;
  /** S-108: cached boards are keyed by path; call after folders are renamed or moved. */
  readonly forgetCaches: () => void;
  /** Records a dual-review receipt on a task (S-69), through the use case the UI watches. */
  readonly reviewReceipts: ReviewReceiptSink;
  /** Binds the checkpoint feature (S-70): it is told whenever a task becomes done. */
  readonly bindBoardTransitionSink: (sink: BoardTransitionSink) => void;
  /** Builds the bundled devia-kanban MCP server config for a project, so
   *  the Claude runner can deliver it via `--mcp-config` (T5). */
  readonly kanbanMcpServer: (projectAbs: string, allowedTools?: readonly string[]) => McpServerConfig;
  /** S-86: board reads/moves for routines, by workspace-relative project, always fresh from disk. */
  readonly boardAccess: SddBoardAccess;
}

export interface SddBoardAccess {
  /** Active (non archived) specs of a project. */
  specs(project: string): Array<{ id: string; title: string }>;
  /** Tasks of one spec in creation order. */
  specTasks(project: string, specId: string): KanbanTask[];
  /** Move through the use case so the board UI refreshes. False when the task is unknown. */
  moveTask(project: string, taskId: string, column: KanbanColumn): boolean;
}

export function buildSddFeature(deps: SddDeps): SddFeatureBuilt {
  const deviaDir = (): string => deps.config.deviaDir();
  const store = new KanbanStore(deviaDir);
  const detector = new BootstrapDetector(deviaDir);
  const notifications = new NotificationStore(deviaDir);
  const injector = new KanbanMcpInjector(deviaDir);
  const watcherRef: { current: KanbanWatcher | null } = { current: null };
  const useCaseRef: { current: KanbanUseCase | null } = { current: null };
  const checkpointSinkRef: { current: BoardTransitionSink | null } = { current: null };

  // Remove the per-project board + bootstrap marker so recreating a
  // project at the same path is treated as first contact again. The
  // notification scrub is done renderer-side (notifications are keyed by
  // the renderer's relative path).
  const purger: SddProjectPurger = {
    purge(absProjectPath: string): void {
      watcherRef.current?.unwatch(absProjectPath);
      store.invalidate(absProjectPath);
      const dir = projectDataDir(deviaDir(), KanbanStore.keyForPath(absProjectPath), absProjectPath);
      for (const file of ['kanban.json', 'bootstrap.json']) {
        try { fs.rmSync(path.join(dir, file), { force: true }); } catch { /* best-effort */ }
      }
    },
  };

  // The agent edits kanban.json from the MCP server process, so drop the cached
  // copy before every read: a routine decides what to do from what is on disk.
  const absOf = (project: string): string | null => {
    try {
      return resolveInsideWorkspace(deps.config, project).abs;
    } catch {
      return null;
    }
  };
  const taskSeq = (t: KanbanTask): number => Number(t.id.replace(/^\D+/, '')) || 0;
  const boardAccess: SddBoardAccess = {
    specs: (project) => {
      const abs = absOf(project);
      if (!abs) return [];
      store.invalidate(abs);
      return store
        .load(abs)
        .specs.filter((s) => s.archivedAt === undefined)
        .map((s) => ({ id: s.id, title: s.title }));
    },
    specTasks: (project, specId) => {
      const abs = absOf(project);
      if (!abs) return [];
      store.invalidate(abs);
      return store
        .load(abs)
        .tasks.filter((t) => t.specId === specId)
        .sort((a, b) => taskSeq(a) - taskSeq(b));
    },
    moveTask: (project, taskId, column) => {
      const abs = absOf(project);
      const useCase = useCaseRef.current;
      if (!abs || !useCase) return false;
      store.invalidate(abs);
      return useCase.moveTask(abs, taskId, column) !== null;
    },
  };

  const feature: Feature = {
    id: 'sdd',
    register(ctx: FeatureContext) {
      registerSddIpc(ctx, {
        config: deps.config,
        translate: deps.translate,
        store,
        detector,
        notifications,
        watcherRef,
        useCaseRef,
        checkpointSinkRef,
      });
      registerVerificationIpc(ctx, deps.config);
    },
    onBeforeQuit() {
      watcherRef.current?.unwatch();
    },
  };

  return {
    feature,
    purger,
    forgetCaches: () => store.invalidateAll(),
    bindBoardTransitionSink: (sink) => {
      checkpointSinkRef.current = sink;
    },
    reviewReceipts: {
      record: (projectAbs, taskId, receipt) => {
        const useCase = useCaseRef.current;
        if (!useCase) return false;
        store.invalidate(projectAbs);
        return useCase.recordDualReview(projectAbs, taskId, receipt) !== null;
      },
    },
    kanbanMcpServer: (projectAbs: string, allowedTools?: readonly string[]): McpServerConfig =>
      injector.serverConfig(projectAbs, allowedTools),
    boardAccess,
  };
}

export { KanbanStore } from './kanban/infrastructure/kanban-store';
export { KanbanUseCase } from './kanban/application/kanban.use-case';
export { specFooter, parseSpecFooter, scanCommitLinks } from './commit/commit-footer';
