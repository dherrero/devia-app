import type { Feature, FeatureContext } from '../../shared/feature';
import type { ClaudeLoginPort } from '../../shared/ports/claude-login.port';
import { ClaudeLoginService } from './application/claude-login-service';
import { readClaudeAuthStatus, spawnLoginProcess } from './infrastructure/claude-login-process';
import { registerClaudeLoginIpc } from './ipc/claude-login.ipc';

/** The one login service of the app: the desktop dialog and the Telegram flow share it, so only one login runs at a time. */
export function createClaudeLoginService(): ClaudeLoginService {
  return new ClaudeLoginService({ spawn: () => spawnLoginProcess(), readStatus: readClaudeAuthStatus });
}

export function buildClaudeLoginFeature(service: ClaudeLoginPort): Feature {
  return {
    id: 'claude-login',
    register(ctx: FeatureContext) {
      registerClaudeLoginIpc(ctx, service);
    },
    onBeforeQuit() {
      service.cancel();
    },
  };
}
