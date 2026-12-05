import * as fs from 'node:fs';
import * as path from 'node:path';

import type { Feature, FeatureContext } from '../../shared/feature';
import type { BoardTransitionSink, ConfigRepository, ReviewReceiptSink, SddProjectPurger } from '../../shared/ports';
import type { McpServerConfig } from '../../../shared/domain/mcp';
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
}

export interface SddFeatureBuilt {
  readonly feature: Feature;
  /** Purges a project's SDD cache on trash (consumed by workspace). */
  readonly purger: SddProjectPurger;
  /** Records a dual-review receipt on a task (S-69), through the use case the UI watches. */
  readonly reviewReceipts: ReviewReceiptSink;
  /** Binds the checkpoint feature (S-70): it is told whenever a task becomes done. */
  readonly bindBoardTransitionSink: (sink: BoardTransitionSink) => void;
  /** Builds the bundled devia-kanban MCP server config for a project, so
   *  the Claude runner can deliver it via `--mcp-config` (T5). */
  readonly kanbanMcpServer: (projectAbs: string) => McpServerConfig;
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
      const dir = path.join(deviaDir(), 'projects', KanbanStore.keyForPath(absProjectPath));
      for (const file of ['kanban.json', 'bootstrap.json']) {
        try { fs.rmSync(path.join(dir, file), { force: true }); } catch { /* best-effort */ }
      }
    },
  };

  const feature: Feature = {
    id: 'sdd',
    register(ctx: FeatureContext) {
      registerSddIpc(ctx, {
        config: deps.config,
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
    kanbanMcpServer: (projectAbs: string): McpServerConfig => injector.serverConfig(projectAbs),
  };
}

export { KanbanStore } from './kanban/infrastructure/kanban-store';
export { KanbanUseCase } from './kanban/application/kanban.use-case';
export { specFooter, parseSpecFooter, scanCommitLinks } from './commit/commit-footer';
