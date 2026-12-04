import { randomUUID } from 'node:crypto';

import { normalizeCheckpointSettings } from '../../../shared/domain/checkpoint';
import type { Feature } from '../../shared/feature';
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
  const feature: Feature = {
    id: 'checkpoint',
    register() {
      /* the renderer surface (event and channel) is registered with the wiring task */
    },
  };
  return { feature, service, sink: { taskClosed: (t) => void service.taskClosed(t) } };
}
