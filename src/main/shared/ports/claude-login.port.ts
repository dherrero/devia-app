import type { ClaudeLoginStartResult, ClaudeLoginSubmitResult } from '../../../shared/domain/claude-login';

/** Renews the Claude Code subscription login (S-80). One login at a time, shared by the desktop and Telegram. */
export interface ClaudeLoginPort {
  start(): Promise<ClaudeLoginStartResult>;
  submitCode(code: string): Promise<ClaudeLoginSubmitResult>;
  cancel(): void;
}
