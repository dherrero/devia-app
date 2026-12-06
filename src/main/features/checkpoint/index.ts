import { randomUUID } from 'node:crypto';

import { IPC } from '../../../shared/contracts/ipc-channels';
import { normalizeCheckpointSettings } from '../../../shared/domain/checkpoint';
import type { Feature, FeatureContext } from '../../shared/feature';
import type { RunGateway } from '../../shared/run-gateway';
import type {
  ActiveContextReader,
  BoardTransitionSink,
  CheckpointMemoryWriter,
  ConfigRepository,
} from '../../shared/ports';
import { CheckpointService } from './application/checkpoint.service';

export interface CheckpointBuildDeps {
  config: Pick<ConfigRepository, 'get'>;
  context: ActiveContextReader;
  memory: CheckpointMemoryWriter;
  /** Where the Telegram relay hears about a suggestion. Absent = no relay line. */
  gateway?: Pick<RunGateway, 'publish'>;
  newId?: () => string;
}

export interface CheckpointBuilt {
  readonly feature: Feature;
  readonly service: CheckpointService;
  /** Hand this to `sdd`: it reports every task that becomes done. */
  readonly sink: BoardTransitionSink;
}

/**
 * Checkpoints at the kanban's natural boundaries (S-70). The settings are read
 * from the config on every decision, so changing them needs no restart.
 */
export function buildCheckpointFeature(deps: CheckpointBuildDeps): CheckpointBuilt {
  const service = new CheckpointService({
    settings: () => normalizeCheckpointSettings(deps.config.get().checkpoint),
    context: deps.context,
    memory: deps.memory,
    newId: deps.newId ?? (() => randomUUID()),
  });
  service.onSuggested((s) => {
    deps.gateway?.publish({
      type: 'checkpoint',
      project: s.project,
      checkpointId: s.checkpointId,
      boundary: s.boundary,
      contextPercent: s.contextPercent,
      specId: s.specId,
      ...(s.taskId !== undefined && { taskId: s.taskId }),
    });
  });
  const feature: Feature = {
    id: 'checkpoint',
    register(ctx: FeatureContext): void {
      service.onSuggested((suggestion) => ctx.send('checkpoint:suggested', suggestion));
      ctx.ipc.handle(IPC.checkpointDecide, (_e, project: unknown) => {
        if (typeof project !== 'string' || project.length === 0) return { suggest: false, contextPercent: null };
        try {
          return service.decideForPlan(project);
        } catch {
          return { suggest: false, contextPercent: null };
        }
      });
    },
  };
  return {
    feature,
    service,
    sink: {
      taskClosed: (t) => {
        try {
          service.taskClosed(t);
        } catch {
          /* a checkpoint must never break whoever reported the task */
        }
      },
    },
  };
}
