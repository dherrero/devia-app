import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { ProbeResult } from '../../../../shared/domain/local-model';
import type { FeatureContext } from '../../../shared/feature';
import { probeLoadedContexts, probeLocalServer } from '../infrastructure/probe-server';

export function registerLocalModelsIpc(
  ctx: FeatureContext,
  probe: typeof probeLocalServer = probeLocalServer,
  contexts: typeof probeLoadedContexts = probeLoadedContexts,
): void {
  ctx.ipc.handle(IPC.localModelsTest, async (_e, input: { baseUrl?: unknown; token?: unknown } | undefined): Promise<ProbeResult> => {
    if (typeof input?.baseUrl !== 'string') return { ok: false, reason: 'invalid_url' };
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    const result = await probe(input.baseUrl, token || undefined);
    if (!result.ok) return result;
    const loaded = await contexts(input.baseUrl, token || undefined);
    const listed = result.models.filter((m) => Object.hasOwn(loaded, m));
    return listed.length ? { ...result, loadedContext: Object.fromEntries(listed.map((m) => [m, loaded[m]!])) } : result;
  });
}
