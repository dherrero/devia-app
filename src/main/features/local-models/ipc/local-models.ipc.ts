import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { ProbeResult } from '../../../../shared/domain/local-model';
import type { FeatureContext } from '../../../shared/feature';
import { probeLocalServer } from '../infrastructure/probe-server';

export function registerLocalModelsIpc(ctx: FeatureContext, probe: typeof probeLocalServer = probeLocalServer): void {
  ctx.ipc.handle(IPC.localModelsTest, async (_e, input: { baseUrl?: unknown; token?: unknown } | undefined): Promise<ProbeResult> => {
    if (typeof input?.baseUrl !== 'string') return { ok: false, reason: 'invalid_url' };
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    return probe(input.baseUrl, token || undefined);
  });
}
