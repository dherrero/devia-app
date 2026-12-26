# Shell actions

Status: implemented
Verified: b08bff62130756f1e2eb66ac2578efbef65c2823

## Purpose

Open or reveal a file or folder, open a project in an IDE, and open the upgrade link.

## Does

- The main window stays on the app page: `will-navigate` is judged by `shell/navigation-policy.ts:navigationVerdict`; http(s) and mailto links open in the system browser, any other URL (project files included) is ignored. A packaged page's URL is `<folder>/#/route`, which cannot be reloaded: the stale-chunk recovery goes to `index.html` (`lazy-chunk-reload.ts:reloadTarget`) and main reloads it when ⌘R lands on the folder (`strandedAppRoute`).
- `shell:openPath` and `shell:reveal` pass through `decideShellPath(raw, roots)` (`src/main/features/shell/path-policy.ts`): only paths inside the allowed roots (workspace, outbox-archive, attachments …) after symlink resolution on both sides; only a safe set of media is opened, everything else is revealed in the file manager; a missing path is denied.
- `shell:listIdes` / `shell:openInIde` use the IDE catalog (`src/shared/domain/ide.ts`, `buildIdeSpawn`, `availableIdes`): vscode, cursor, windsurf, zed, sublime, intellij, webstorm, pycharm, android-studio, xcode, with per-OS launch handles (macOS `open -a`, Windows/Linux CLI on PATH) detected in `src/main/features/shell/ide.ts`.
- `shell:open-upgrade` builds the upgrade deep link from `DEVIA_SAAS_URL` (`buildUpgradeUrl`, slug URL-encoded, trailing slash stripped); with no origin configured it opens nothing.

## Does NOT

- Does NOT execute arbitrary commands (that is [terminal.md](terminal.md) or Telegram `/exec`).
- Does NOT open paths outside the allowed roots.

## Entry points

- `src/main/features/shell/index.ts:buildShellFeature` — IPC
- `src/main/features/shell/path-policy.ts:decideShellPath`
- `src/main/features/shell/ide.ts` — IDE detection
- `src/shared/domain/ide.ts:IDE_CATALOG`

## IPC / MCP surface

- `shell:openPath`, `shell:reveal`, `shell:openInIde`, `shell:listIdes`, `shell:open-upgrade`.

## Persistence

None.

## Config

Env `DEVIA_SAAS_URL` (optional).

## Gotchas

- The renderer hands these channels paths an agent may have chosen (outbox cards, tool-call chips), hence the policy.

## Tests

`src/main/features/shell/**/*.test.ts`.

## Related

[security.md](security.md), [outbox.md](outbox.md)
