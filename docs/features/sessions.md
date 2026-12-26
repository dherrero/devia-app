# Sessions (chat history)

Status: implemented
Verified: b08bff62130756f1e2eb66ac2578efbef65c2823

## Purpose

Persists each project's chat history on disk, with a native-agent identity per session, and lets the user switch, adopt, delete and list sessions.

## Does

- `FsSessionStore` (`src/main/features/sessions/infrastructure/fs-session-store.ts`) writes `~/.devia-app/projects/<key>/session-<uuid>.json` (`<key>` is the project's absolute path with separators turned into `-`, `projectKey()`), next to that project's kanban and memory.
- Every read/write goes through `parsePersistedSession()` (`src/shared/domain/session.ts`), which tolerates missing optional fields.
- `PersistedSession` carries: messages, `agentId` + `agentSessionId` (native conversation id, stamped by `SaveChatUseCase` from the transcript with `extractSessionIdentity()`), `runMode`, `stats`, `workdir` + `worktreeBranch` (isolated panes), title, and `preferredAgentId` (S-53: the agent chosen for this session; distinct from `agentId`, the last agent that produced it). Both save paths keep it: `SaveChatUseCase` never erases a stored value, and writes a choice made before the session existed.
- Use cases: `LoadChatsUseCase`, `SaveChatUseCase` (`chats:save`, and `chats:save-as` for a split pane under its own `sessionId`), `ListSessionsUseCase`, `SwitchSessionUseCase`, `AdoptSessionUseCase` (`session:adopt`, loads a session under an additional pane's identity), `DeleteSessionUseCase`, `LoadActiveStatsUseCase`, `AggregateStatsUseCase`.
- Busy guards in main (authoritative, also for Telegram/queue races): `SwitchSession`/`AdoptSession` throw `SESSION_BUSY` (a run is active) and `SESSION_QUEUE_PENDING` (parked items would dispatch into the new session); `DeleteSession` throws `SESSION_BUSY` only for the ACTIVE session. Codes are untranslated; the renderer maps them to i18n toasts.
- A session produced by a routine run carries `routine: { id, name, runId }` (S-86, [routines.md](routines.md)): `parsePersistedSession` keeps a well-formed marker and drops a malformed one, `SaveChatUseCase` (both save paths) never erases it, `ListSessionsUseCase` exposes it as `SessionMeta.routine`, and it is written under the BASE project with the run's own session id, so it is listed but never the project's active session. The sidebar card shows the routines icon at the far right of its second row and cannot be opened while the run is alive.
- Deleting a session that carries `worktreeBranch` also tears down its worktree and branch (best effort, after the history delete).
- **Automatic cleanup (S-104).** At startup, once the window reports the sessions held by saved split layouts (`sessions:mounted`), `PruneSessionsUseCase` deletes sessions unused for more than `sessionRetention.days` (config; on by default, 30 days, 1–3650; Settings › Workspace › History). Age is the newest of `updatedAt` and the file time. Kept: each project's active session and the last one seen for it (`~/.devia-app/retention-active-sessions.json`), sessions in saved split layouts or in use, unreadable files. A broken `settings.json` also turns the feature off. Nothing is deleted if `settings.json` or `state.json` cannot be read, or the setting is malformed. Git worktrees and branches are left alone. Each deleted session's cost is first saved to `~/.devia-app/session-stats-archive.json`, so the all-time total does not drop. The renderer gets `sessions:pruned` and reloads the list.
- Sidebar shows an agent badge per session (`SessionMeta.agentId`, warning tint when it differs from the active agent) and a "Panel" badge for sessions mounted in a split pane.

## Does NOT

- Does NOT sync sessions between machines or to a server.
- Does NOT list sessions of CLIs that Devia did not run, unless imported ([session-import.md](session-import.md)).
- Does NOT clean up while the app stays open (only at startup), and does NOT touch the agent CLIs' own transcripts.
- Does NOT keep the chat message thread of a deleted session; there is no undo.
- A session running as a split pane (`registry.isRunning(sessionId)`) refuses deletion.

## Entry points

- `src/main/features/sessions/index.ts:buildSessionsFeature` — wiring
- `src/main/features/sessions/application/save-chat.use-case.ts:SaveChatUseCase` — persist
- `src/main/features/sessions/application/switch-session.use-case.ts:SwitchSessionUseCase` — switch
- `src/main/features/sessions/application/adopt-session.use-case.ts:AdoptSessionUseCase` — adopt into a pane
- `src/main/features/sessions/application/delete-session.use-case.ts:DeleteSessionUseCase` — delete
- `src/main/features/sessions/infrastructure/fs-session-store.ts:FsSessionStore` — disk store
- `src/shared/domain/session.ts:parsePersistedSession` — boundary parser
- `src/shared/domain/chat.ts` — `ChatMessage`, `ContentBlock`, `ToolCallRecord`

## IPC / MCP surface

- `chats:loadAll`, `chats:save`, `chats:save-as`, `sessions:list`, `sessions:active-stats`, `stats:aggregate`, `session:switch`, `session:adopt`, `session:delete`, `session:reset`, `session:handoff`, `sessions:pruned`, `sessions:mounted`.

## Persistence

`~/.devia-app/projects/<key>/session-<uuid>.json`. `<key>` folds the path, so two projects can collide: `project.json` in the folder records its owner and the second one gets `<key>-<hash>` (`src/main/shared/persistence/project-data.ts`). `preferredAgentId` is an optional string inside the session file.

## Config

None specific.

## Gotchas

- Persistence for an additional pane is saved under the REAL base project with its own `sessionId` (not a synthetic folder), so `listSessions(base)` lists it and it survives restarts.
- `closePane` and adoption call `flushSave(key)` BEFORE `clearChat(key)`, else a pending debounced save persists an empty transcript.
- A `session-*.json` with invalid content is renamed to `session-*.json.corrupt` when it is loaded or listed (T-685): it stops being listed, is never deleted, and the user is told. One that cannot be read is left alone, and a later save moves it aside before writing. A failed save reaches the chat as an error toast. Still open: opening a future `schemaVersion` read-only.
- `messageCount` in the session list ignores `system` markers ("session reset"), so a fresh session reads 0, matching its "(sin mensajes)" title (T-676).
- Rebuild of messages after load uses `PersistedAgentEvent`; usage fields must be added there to survive reload ([session-stats.md](session-stats.md)).

## Tests

- `src/main/features/sessions/**/*.test.ts`, `src/shared/domain/session.test.ts`.

## Related

- [session-handoff.md](session-handoff.md), [session-import.md](session-import.md), [split-view.md](split-view.md), [session-stats.md](session-stats.md), [run-modes.md](run-modes.md)
