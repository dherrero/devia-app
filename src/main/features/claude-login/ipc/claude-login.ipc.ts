import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { ClaudeLoginSubmitResult } from '../../../../shared/domain/claude-login';
import type { ClaudeLoginPort } from '../../../shared/ports/claude-login.port';
import type { FeatureContext } from '../../../shared/feature';

/** A pasted code is a short opaque string; anything bigger is not one. */
const MAX_CODE_LENGTH = 512;

export function registerClaudeLoginIpc(ctx: FeatureContext, service: ClaudeLoginPort): void {
  ctx.ipc.handle(IPC.claudeLoginStart, () => service.start());
  ctx.ipc.handle(IPC.claudeLoginSubmit, async (_event, code: unknown): Promise<ClaudeLoginSubmitResult> => {
    if (typeof code !== 'string' || code.trim().length === 0 || code.length > MAX_CODE_LENGTH) {
      return { ok: false, error: 'rejected' };
    }
    return await service.submitCode(code);
  });
  ctx.ipc.handle(IPC.claudeLoginCancel, () => {
    service.cancel();
  });
}
