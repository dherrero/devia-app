import type { Feature, FeatureContext } from '../../shared/feature';
import { registerLocalModelsIpc } from './ipc/local-models.ipc';

export function buildLocalModelsFeature(): Feature {
  return {
    id: 'local-models',
    register(ctx: FeatureContext) {
      registerLocalModelsIpc(ctx);
    },
  };
}

export { probeLoadedContext, probeLocalServer } from './infrastructure/probe-server';
