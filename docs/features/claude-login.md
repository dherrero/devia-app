# Claude login renewal

Status: implemented
Verified: 33c94c7 (origin/dev the branch was rebased on; real-CLI behaviour still UNVERIFIED, see Gotchas)

## Purpose

Renews the Claude Code subscription login from Devia when it expires ("this login reached its time limit and cannot be renewed"), from the desktop app or from Telegram when the user is away from the machine. The CLI cannot renew it alone: it needs a browser login, so Devia runs `claude auth login`, hands the user the authorize URL and gives the pasted code back. S-80.

## Does

- Detects the expiry: `claude.explain.ts` / `claude.matchers.ts` read `login reached its time limit`, `cannot be renewed` or ``claude auth login`` and produce the `login_expired` error (`AGENT_ERROR_CODES`, `agent_error.login_expired.*` in es/en) with a `login` action.
- `ClaudeLoginService` (`src/main/features/claude-login/application/claude-login-service.ts`) runs ONE `claude auth login --claudeai` at a time: extracts the authorize URL from its output (`extractAuthUrl`, Anthropic hosts only, and only once whitespace follows it so a URL cut by a read boundary is never used), writes the pasted code to its stdin and reports success only when the CLI exits 0 AND `claude auth status` says `loggedIn`. `start()` returns a `sessionId`; `submitCode(sessionId, code)` and `cancel(sessionId)` ignore any other id, so a stale desktop dialog cannot answer or kill the Telegram login (and the reverse). `cancel()` without an id (app quit) cancels whatever runs.
- Timeouts: 15 s for the CLI to print the URL, 30 s to exit after the code (a wrong code may leave it re-prompting), 10 min for the whole login. A timeout or `cancel()` kills the process; Devia never writes credentials itself, so the previous session is untouched.
- `spawnLoginProcess` (`infrastructure/claude-login-process.ts`) spawns over plain pipes through the same bin/env helpers as the launcher (`buildSpawnEnv`, `createCommandInvocation`, `killProcessTree`) with `BROWSER=/usr/bin/true` (not on Windows) so no browser opens on the host.
- Desktop: the `login` action of `ds-agent-error-card` opens `ds-claude-login-dialog` when the error is `login_expired` for `claude`: link (open / copy), code field, Send; on success the failed turn is retried. A rejected code, timeout or exit shows the error and "Try again" starts a new login. Closing the dialog cancels the login in main.
- Telegram: when a run started from Telegram ends with `login_expired`, the router (`command-router.ts`: `sendLoginLink`, `takeLoginCode`) sends the link (Markdown-escaped: legacy Markdown would otherwise italicise the URL's underscores) and takes the next plain message as the code (`/commands`, `!exec` and `cancelar` still work), deletes the code message best-effort (`IncomingMessage.deleteSelf`, `TelegramClient.deleteMessage`) and re-runs the failed instruction. A second run failing while a login is pending joins it (one link, one code; both are re-run after it). A rejected code sends a fresh link; if the service no longer has that login (`no_session`) the text is NOT consumed or deleted and runs as a normal message.
- Secrets: the code is never stored anywhere because it only goes to the process stdin; `src/main/shared/redact-secrets.ts` redacts the authorize URL in anything stored or shown. `redactLoginSecrets` (`login-output.ts`) is a helper covered by tests but not wired into any production path.
- One service instance (`composition-root.ts: claudeLogin`) serves the IPC and the Telegram router, so only one login runs at a time (a second start answers `busy`).

## Does NOT

- Does NOT renew anything but Claude's subscription login (no other agent, no API key, no `--console`).
- Does NOT warn before the login expires (`claude auth status` exposes `loginExpiresAt`; unused).
- Does NOT use `claude setup-token` / `CLAUDE_CODE_OAUTH_TOKEN`, and does NOT help with remote-desktop tools.
- Does NOT store the code or the URL: not in the session, the kanban, the audit log or the memory.
- Does NOT start a Telegram flow for runs started from the desktop (the desktop user has the dialog).
- Does NOT use a pseudo-terminal: if a CLI version stops accepting the code over a pipe, only `spawnLoginProcess` needs to change.
- Does NOT translate `claude_login.*` outside `es` and `en` (S-27).

## Entry points

- `src/main/features/claude-login/index.ts:buildClaudeLoginFeature` / `createClaudeLoginService`
- `src/main/features/claude-login/application/claude-login-service.ts:ClaudeLoginService`
- `src/main/features/claude-login/application/login-output.ts:extractAuthUrl`
- `src/main/features/claude-login/infrastructure/claude-login-process.ts:spawnLoginProcess`
- `src/main/features/claude-login/ipc/claude-login.ipc.ts:registerClaudeLoginIpc`
- `src/main/shared/ports/claude-login.port.ts:ClaudeLoginPort`
- `src/shared/domain/claude-login.ts` — result types
- `src/renderer/app/features/chat/chat-panel/components/claude-login-dialog/claude-login-dialog.component.ts`
- `tools/agent-e2e/claude-login-probe.cjs` — manual probe against the real CLI

## IPC / MCP surface

- `claude-login:start`, `claude-login:submit` (`code`, `sessionId`), `claude-login:cancel` (`sessionId`) (`window.devia.claudeLogin.*`, `ElectronApiService.claudeLoginStart|Submit|Cancel`). `submit` answers `no_session` without a usable session id and `rejected` for a non-string, blank or >512-char code, without reaching the service; `cancel` without a usable id does nothing. No MCP tool.

## Persistence

None.

## Config

None.

## Gotchas

- UNVERIFIED: that the real CLI accepts the code over a plain pipe without a TTY and exits 0 on success. The spike (2026-12-10) showed it prints the URL (redirect `https://platform.claude.com/oauth/code/callback`, no localhost) and the prompt `Paste code here if prompted >`; completing a login was not done to avoid replacing the user's session. Run `node tools/agent-e2e/claude-login-probe.cjs` (and `--pty` under `ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron` if pipes fail).
- Success needs exit code 0 AND `loggedIn`: when the login expired the CLI may still report `loggedIn: true`, so status alone does not tell.
- Windows: `BROWSER` is not set (no `/usr/bin/true`), so a Telegram-triggered login can open a browser on the host, and through the `cmd.exe` shim a missing `claude` reads as `spawn_failed`, not `not_installed`.
- The Telegram flow keeps one remembered instruction per project (the last remote one in flight); with a queue, the re-run is the latest remote text.
- `tools/i18n-keys.test.ts` counts the es/en-only keys (S-27 ratchet): this feature added 21.

## Tests

`src/main/features/claude-login/**/*.test.ts` (service with a fake process, output parsing, a real child standing in for the CLI, IPC), `src/main/shared/redact-secrets.test.ts`, `explain/claude.explain.test.ts`, `matchers/matchers.test.ts`, `command-router.test.ts` ("Claude login renewal"), `telegram-client.test.ts` and `telegram-controller.test.ts` (delete), `claude-login-dialog.component.spec.ts`, `agent-error-card.component.spec.ts`. NOT covered: the real CLI end to end (manual probe) and the dialog's look in the running app.

## Related

[cli-adapters](cli-adapters.md) (error explainers), [telegram-controller](telegram-controller.md), [chat-ui](chat-ui.md)
