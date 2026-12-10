# Claude login renewal

Status: partial
Verified: UNVERIFIED (work in progress on feature/claude-login-renewal; filled in by the docs task of S-80)

## Purpose

Renews the Claude Code subscription login from Devia when it expires ("this login reached its time limit and cannot be renewed"), including from Telegram when the user is away from the machine. S-80.

## Does

- `ClaudeLoginService` (`src/main/features/claude-login/application/claude-login-service.ts`) runs ONE `claude auth login --claudeai` at a time: extracts the authorize URL from its output, writes the pasted code to its stdin and reports success only when the CLI exits 0 and `claude auth status` says `loggedIn`.
- Timeouts: 15 s to print the URL, 30 s to exit after the code, 10 min for the whole login; a timeout or cancel kills the process and leaves the previous session untouched.
- `extractAuthUrl` only accepts Anthropic authorize URLs; `redactLoginSecrets` and `src/main/shared/redact-secrets.ts` hide the URL and the code in anything stored or shown.
- `spawnLoginProcess` (`infrastructure/claude-login-process.ts`) spawns over plain pipes with `BROWSER=/usr/bin/true` so no browser opens on the host.

## Does NOT

- Does NOT renew anything but Claude's subscription login (no other agent).
- Does NOT warn before the login expires (`claude auth status` exposes `loginExpiresAt`; unused).
- Does NOT use `claude setup-token` / `CLAUDE_CODE_OAUTH_TOKEN`.
- Does NOT store the code anywhere.

## Entry points

- `src/main/features/claude-login/application/claude-login-service.ts:ClaudeLoginService`
- `src/main/features/claude-login/application/login-output.ts:extractAuthUrl`
- `src/main/features/claude-login/infrastructure/claude-login-process.ts:spawnLoginProcess`
- `src/main/shared/ports/claude-login.port.ts:ClaudeLoginPort`
- `src/shared/domain/claude-login.ts` — result types

## IPC / MCP surface

None yet (the IPC channels arrive with the wiring task).

## Persistence

None.

## Config

None.

## Gotchas

- UNVERIFIED: whether the CLI accepts the code over a pipe without a TTY (probe: `tools/agent-e2e/claude-login-probe.cjs`).

## Tests

`src/main/features/claude-login/**/*.test.ts`, `src/main/shared/redact-secrets.test.ts`.

## Related

[cli-adapters](cli-adapters.md), [telegram-controller](telegram-controller.md)
