import type { FeatureContext } from '../../../shared/feature';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { KeepAwakeService } from '../application/keep-awake-service';

export function registerKeepAwakeIpc(
  ctx: FeatureContext,
  service: Pick<KeepAwakeService, 'status' | 'setEnabled'>,
): void {
  ctx.ipc.handle(IPC.keepAwakeGet, () => service.status());
  ctx.ipc.handle(IPC.keepAwakeSet, (_e, on: unknown) =>
    typeof on === 'boolean' ? service.setEnabled(on) : service.status(),
  );
}
