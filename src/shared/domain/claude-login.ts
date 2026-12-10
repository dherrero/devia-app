/** Outcome of asking Devia to start renewing the Claude Code login (S-80). */
export type ClaudeLoginStartResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly error: 'busy' | 'not_installed' | 'no_url' | 'spawn_failed' };

/** Outcome of handing the pasted code to the login in progress. */
export type ClaudeLoginSubmitResult =
  | { readonly ok: true; readonly email?: string }
  | { readonly ok: false; readonly error: 'no_session' | 'rejected' | 'timeout' | 'process_exited' };
