import type { ClaudeLoginStartResult, ClaudeLoginSubmitResult } from '../../../shared/domain/claude-login';

/** Renews the Claude Code subscription login (S-80). One login at a time, shared by the desktop and Telegram. */
export interface ClaudeLoginPort {
  start(): Promise<ClaudeLoginStartResult>;
  submitCode(sessionId: string, code: string): Promise<ClaudeLoginSubmitResult>;
  /** With an id, only that login is cancelled; without one, whatever is running (app quit). */
  cancel(sessionId?: string): void;
}
