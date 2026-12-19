import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { ClaudeLoginSubmitResult } from '../../../../shared/domain/claude-login';
import type { ClaudeLoginPort } from '../../../shared/ports/claude-login.port';
import type { FeatureContext } from '../../../shared/feature';

/** A pasted code is a short opaque string; anything bigger is not one. */
const MAX_CODE_LENGTH = 512;

export function registerClaudeLoginIpc(ctx: FeatureContext, service: ClaudeLoginPort): void {
  ctx.ipc.handle(IPC.claudeLoginStart, () => service.start());
  ctx.ipc.handle(IPC.claudeLoginSubmit, async (_event, code: unknown, sessionId: unknown): Promise<ClaudeLoginSubmitResult> => {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return { ok: false, error: 'no_session' };
    if (typeof code !== 'string' || code.trim().length === 0 || code.length > MAX_CODE_LENGTH) {
      return { ok: false, error: 'rejected' };
    }
    return await service.submitCode(sessionId, code);
  });
  ctx.ipc.handle(IPC.claudeLoginCancel, (_event, sessionId: unknown) => {
    if (typeof sessionId === 'string' && sessionId.length > 0) service.cancel(sessionId);
  });
}
