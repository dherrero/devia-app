# SDD board (`devia-kanban`)

Status: implemented
Verified: 68e6d44

## Purpose

Spec-driven development: a per-project kanban of specs and tasks that the agent drives through MCP tools and the user watches live.

## Does

- Storage `~/.devia-app/projects/<key>/kanban.json` via `KanbanStore`; `KanbanUseCase` implements the board; `KanbanWatcher` reflects MCP-side mutations into the UI (`kanban:changed`). State never lives in the repo.
- `devia-kanban` MCP server (`src/main/features/sdd/mcp-server/server.ts`, `kanban-tools.ts:KANBAN_TOOLS`): `kanban_create_spec`, `kanban_create_task`, `kanban_list`, `kanban_list_specs`, `kanban_get_task`, `kanban_update_task`, `kanban_move_task`, `kanban_comment`, `kanban_close_task`, `kanban_request_user_input`, `kanban_record_subagent`, `kanban_archive_spec`, `kanban_reopen_spec`, `kanban_verify_task` (14).
- Optional tool allowlist: `kanban-mcp-injector.ts:serverConfig(projectAbs, allowedTools?)` adds `--tools a,b`; the server then lists exactly those (also on an empty board) and refuses other calls with `isError`. Unknown names are ignored, an empty list allows nothing, no `--tools` means no filter. Only a worker whose context limits kanban to `read` or `read-comment` passes it (`claude-runner/infrastructure/worker-context-filter.ts:kanbanToolsFor`, [cross-agent.md](cross-agent.md)).
- Verification receipts (S-68): `kanban_verify_task(taskId)` runs the project's configured commands (`DeviaConfig.verification.projects[<base checkout>]`: `mode` `warn|block` + `commands[{id,label,command,args[]}]`, edited only in Settings → Devia Method). `src/main/features/sdd/verification/run-verification.ts` spawns each command with `shell: false` and an argv array, in a cwd whose real path is inside the project or `<deviaDir>/worktrees`, with an allow-listed env, a 10-minute timeout per command (tree kill) and a 5 MiB raw log created exclusively (`wx`, mode 0600) in `<deviaDir>/verification-logs/` — never inside the cwd, which the agent controls; the log is NOT redacted. The receipt (`KanbanTask.verification`: `commit` = HEAD, or `<HEAD>+<tree>` when the working tree differs from HEAD (`git write-tree` over a temporary index), per command exit code, sha256 of the output, a tail of at most 20 lines / 4 KB with secret shapes redacted by `redactSecrets` — Authorization/Cookie headers, Bearer/Basic, URL credentials, `--password x` flags, `key: value` pairs, GitHub/OpenAI/AWS/Slack/JWT tokens, PEM private keys) is stored on the task and a thread event is added. `kanban_close_task` and `kanban_move_task` to `done` go through the same gate (`verificationGate` in `kanban-tools.ts`), which calls `decideClose` (`src/shared/domain/verification.ts`): with no config it behaves as before; in `warn` it closes and marks the task `unverified`/`failed` (card badge `dsk-verify`, text ` (unverified)` in the tool result); in `block` it refuses unless a passing receipt exists for the current tree identity. A configuration that exists but cannot be read or parsed (`'invalid'`) refuses the close and the verify instead of behaving as not configured. The agent never passes a command.
- Dual review receipt (S-69): `KanbanTask.reviewReceipt` (`DualReviewReceipt`) is written by `ReviewDualUseCase` through `ReviewReceiptSink` (bound to the same `KanbanUseCase` the UI watches, `buildSddFeature().reviewReceipts`), adds the thread event `sdd.event.dual_review` and is shown in the task detail (`ds-ticket-review-receipt`). It is evidence, not a gate: `kanban_close_task` does not read it. See [cross-agent.md](cross-agent.md).
- Checkpoint hook (S-70): `emitChanged` also reports each task that became done (`diffForClosures`) to the late-bound `BoardTransitionSink` of the checkpoint feature (`bindBoardTransitionSink`). See [checkpoint.md](checkpoint.md).
- Empty-board tool gating: `tools/list` advertises only `kanban_create_spec` and `kanban_create_task` while the board has 0 specs and 0 tasks (`advertisedKanbanTools`), saving ~2k tokens per turn; `callKanbanTool` still dispatches the full set.
- `kanban_list` is paginated and filtered (`specId`, `column`, `includeArchived`, `verbose`, `limit` default 30, `offset`) and returns lightweight cards unless `verbose`; `kanban_list_specs` is the cheapest overview.
- `kanban_update_task` edits title/body/specId/dependsOn and re-runs the dependency block state (clearing the last unmet dependency unblocks; adding one blocks a live task). Tasks are `backlog | todo | in_progress | blocked | done`; a task with unmet `dependsOn` is created blocked.
- Archive: `kanban_archive_spec` is a logical delete (`archivedAt`) refused with open tasks unless `force`; archived specs are hidden from every list and the UI unless `includeArchived`. The board UI shows "Spec finished · Close spec" when a single-spec filter has every task done (`kanban:archive-spec`). Reopen is MCP-only.
- Viewing archived specs (S-105): `kanban:board` / `kanban:changed` carry the full board; `KanbanStateService.fullBoard` holds it and `board` is the active-only view (`activeBoard`, `renderer/app/features/kanban/utils/kanban-filters.ts`) used everywhere else. The board modal has a "Show archived" checkbox (off on every open) that adds archived specs to the spec filter in `--dv-warn`; "All specs" stays active-only and a selected archived spec is read-only. Notifications and checkpoints are computed on active specs only.
- Export / import (S-97): every spec, task, thread message and subagent-log entry carries a `uuid` (`newUuid()`, `src/shared/domain/kanban.ts`); `S-n` / `T-n` stay LOCAL labels (agents, UI and MCP keep using them) and the uuid is the identity across projects and the base for a future sync. `KanbanStore.load` mints missing uuids once and persists them, and specs now carry `updatedAt`. The board toolbar exports the whole board or chosen specs to a `devia-kanban-export` v1 `.json` (`buildKanbanExport` / `parseKanbanExport` in `src/shared/domain/kanban-export.ts`: references become uuids, dependencies pointing outside a partial selection are dropped and counted) and imports one with `KanbanUseCase.importExport` → `mergeKanbanExport` (`kanban-import.ts`): unknown uuid is created with fresh `S-n`/`T-n`; a known uuid is overwritten only when the file's `updatedAt` is newer; thread, subagent log and linked commits are always unioned by uuid, so re-importing changes nothing and never loses a comment. The import is atomic (an invalid file touches nothing) and the main process owns the file path through native dialogs (`kanban-transfer.ts`, `FileDialogs`); the renderer never sends a path. The UI lists active specs only; exporting every spec also carries archived ones. Ids quoted inside system thread messages (`systemParams`) keep the source project's `T-n`.
- Commit ⇄ task traceability: closing commits carry a `Spec: S-<n>-T-<n>` trailer; `scanCommitLinks` folds recent git history into each task's `linkedCommits` (`src/main/features/sdd/commit/commit-footer.ts`).
- Planner/bootstrap: `PrepareUseCase` turns a bootstrap decision (`newProject` flag in the per-project cache) into an agent instruction for new (`init`, creates the first spec) or existing (`prepare`, analyse + backlog) projects; the renderer dispatches it through `sendInstruction`.
- Notifications: `board-reconciler.ts` and `notification-store.ts` raise board events (`sdd:notification*` channels).
- In plan mode the plan protocol makes the agent persist the plan on the board (one spec, one task per step in `todo`, `dependsOn`) before `devia_plan_approve` ([run-modes.md](run-modes.md)).
- Dependencies: a new task is `blocked` only while a dependency is not `done`; finishing or deleting a task unblocks the tasks that were waiting only on it.

## Does NOT

- Does NOT run the tasks itself: the active agent executes them; there is no Devia-side orchestrator (spec S-26 `devia_spawn_agent` is blocked, not implemented).
- Does NOT let the board edit a spec after creation (only archive/reopen); tasks can be edited.
- Does NOT keep the board in the repository; the only file form is the on-demand JSON export/import above (no markdown export, no sync).
- Does NOT migrate orphan boards created under worktree keys (fixed going forward by base-checkout identity).
- Does NOT sandbox verification: the configured commands (tests) run code the agent wrote, and the config lives in `devia-app.config.json`, which an agent with file access could edit. The guarantee is that an agent cannot pass a command, not isolation.
- Does NOT let an agent waive `block`; closing from the board UI is unchanged and is the user's way out for tasks without code.
- Does NOT yet let a task choose among the configured commands (planned evolution).
- Does NOT reopen archived specs from the UI (reopen is MCP-only), nor let the board create, drag or close anything in an archived spec.

## Entry points

- `src/main/features/sdd/index.ts:buildSddFeature` — wiring
- `src/main/features/sdd/kanban/application/kanban.use-case.ts:KanbanUseCase`
- `src/main/features/sdd/kanban/infrastructure/kanban-store.ts:KanbanStore`
- `src/main/features/sdd/mcp-server/kanban-tools.ts:KANBAN_TOOLS`
- `src/main/features/sdd/mcp-server/kanban-mcp-injector.ts` — server config
- `src/main/features/sdd/watch/kanban-watcher.ts:KanbanWatcher`
- `src/main/features/sdd/prepare/prepare.use-case.ts:PrepareUseCase`
- `src/main/features/sdd/commit/commit-footer.ts` — trailer parsing
- `src/main/features/sdd/ipc/sdd.ipc.ts`
- `src/main/features/sdd/ipc/kanban-transfer.ts` — export/import over native dialogs
- `src/main/features/sdd/kanban/application/kanban-import.ts:mergeKanbanExport`
- `src/shared/domain/kanban-export.ts` — file format
- `src/renderer/app/features/kanban/kanban-modal.component.ts` — board UI

## IPC / MCP surface

- MCP tools above; IPC `kanban:board`, `kanban:task`, `kanban:create-task`, `kanban:update-task`, `kanban:move-task`, `kanban:comment`, `kanban:close-task`, `kanban:block-task`, `kanban:unblock-task`, `kanban:delete-task`, `kanban:archive-spec`, `kanban:export`, `kanban:import` (S-97), `kanban:mark-read`, `kanban:agent-wake`, `kanban:changed`, `sdd:bootstrap`, `sdd:prepare`, `sdd:create-spec`, `sdd:notifications:*`, `sdd:notification`, `sdd:notify-os`, `sdd:mark-engaged`, `sdd:mark-handled`, `verification:get`, `verification:set` (S-68).

## Persistence

`~/.devia-app/projects/<key>/kanban.json`; `newProject` flag in the per-project cache.

## Config

`verification.projects[<base checkout>]` (S-68) in `devia-app.config.json`; written only through `verification:set`, which validates with `parseProjectVerification` (a malformed value is rejected; a malformed value on disk is treated as not configured).

## Gotchas

- Identity is the BASE checkout (a session worktree path would fragment boards).
- The server is injected for every Claude run (the planner needs it even in plan mode), hence the empty-board gating.
- UNVERIFIED: that the MCP child's `process.cwd()` equals the agent's working directory for every CLI; `kanban_verify_task` fails closed with `cwd not allowed` when it is outside the project and `<deviaDir>/worktrees`.
- UNVERIFIED on Windows: with `shell: false` a bare `npm` does not resolve (`npm.cmd`); configure `npm.cmd`.
- The receipt is valid only for the exact HEAD + working tree it ran on: a new commit or any edit afterwards makes it stale (`unverified`/refused), so verify after the task's last commit.
- Known minors, not fixed: `HOME`/`APPDATA` and the host `PATH` reach the commands (a relative PATH entry would resolve to agent-planted binaries); on Windows a planted `npm.exe` in the cwd wins and orphaned grandchildren survive `taskkill`; a POSIX command that daemonises with `setsid` survives the process-group kill; there is no overall time cap across commands; the raw log ignores backpressure.
- The Devia Method keeps its plan, ledger and "done" state on this board (no plan or ledger files): see [starter-kits.md](starter-kits.md).

## Tests

`src/main/features/sdd/**/*.test.ts`.

## Related

[starter-kits.md](starter-kits.md), [run-modes.md](run-modes.md), [ui-tools.md](ui-tools.md), [../reference/mcp-servers.md](../reference/mcp-servers.md)
