# Checkpoints

Status: implemented (desktop and a Telegram line; not exercised with a real agent yet)
Verified: 01d1648a3a2d5c253437e74a4f44db48e767bfd6

## Purpose

At the natural boundaries of the kanban (a task closed, a plan approved, a spec finished) Devia suggests a clean cut when the context is heavy, saves a checkpoint and offers to continue in a fresh session of the same agent (S-70). ECC has to guess such points ("every ~50 tool calls"); Devia knows them.

## Does

- Decision (`src/shared/domain/checkpoint.ts:decideCheckpoint`): a finished spec always suggests; a closed task or an approved plan suggests when the context fill is at or above `thresholdPercent` (default 50, clamped 10..95); an unknown fill (`null`: the agent does not report it) NEVER suggests for those two; after a suggestion the next one in the same project needs 10 more points. `contextPercentOf` derives the fill from `contextTokens`/`contextWindow` and returns `null` unless both are known.
- Detection of the closed task and the finished spec: `sdd` observes every board it writes; `diffForClosures` (`src/main/features/sdd/notifications/board-reconciler.ts`) lists the tasks that became done between two boards with the open tasks of their spec (the first board seen is only a baseline; archived or unknown specs never report; of several tasks of one spec closed together only the last is `spec_done`). `sdd.ipc.ts:emitChanged` hands each to the `BoardTransitionSink` bound with `sddBuilt.bindBoardTransitionSink`; a throwing sink never breaks the board update.
- `CheckpointService` (`src/main/features/checkpoint/application/checkpoint.service.ts`): `taskClosed` decides, and ONLY when it suggests writes the brief to memory (`CheckpointMemoryWriter` → `memoryBuilt.saveCheckpoint`, a plain non-auto session summary starting with `Checkpoint for spec …`: spec, open tasks, branch, HEAD, context) and tells its listeners; `decideForPlan` answers the plan card and saves/emits nothing. Settings are read on every call. State (last suggested fill per project, reset after a 15 point drop) is in memory.
- Surfaces: `checkpoint:suggested` (renderer event, carries the brief), `checkpoint:decide` (IPC, plan card), and a `checkpoint` gateway event WITHOUT the brief for the Telegram relay (`telegram-controller/application/checkpoint-line.ts`: one Spanish line per suggestion, only to the chat that drives the project, for a closed task or a finished spec).
- Renderer: `CheckpointStateService` keeps the latest suggestion per project; `ds-checkpoint-banner` (above the composer) offers "continue in a fresh session" or "not now", and is hidden while that session has a run in progress (resetting then would lose the partial reply); `ChatPanelComponent.continueFromCheckpoint` resets the session (`resetSession`). After a closed task it then sends `buildFreshSessionPrompt(brief)` as the first message in the session's current run mode; after a finished spec it sends nothing (no prompt, no tokens spent): the brief is already in memory. The plan-approval card (`ds-ui-plan-card`) shows a checkbox "Run it in a fresh session" when `ui-tool-host` got `suggest: true` from `checkpoint:decide` (1.5 s timeout; a failure, a "no" or a hang mean no option and today's flow): both accept buttons then return `freshSession: true`, `UiFollowUpRun.freshSession` makes `runFollowUp` reset first, and the plan, which is inlined in the follow-up prompt, starts the new session. `freshSession` never reaches the agent (`renderPlanApproveResult` ignores it).
- Config `DeviaConfig.checkpoint` (`enabled` true by default, `thresholdPercent` 50) with a block in Settings › Execution.

## Does NOT

- Does NOT compact, restart or switch anything by itself: the fresh session is always the user's click (or the unticked-by-default plan option).
- Does NOT guess the context: with an agent that does not report it, only a finished spec suggests.
- Does NOT keep its suggestion state across a restart, nor remember a dismissed suggestion across one.
- Does NOT offer a button on Telegram (there is none): the line only says the state is saved.
- Does NOT save a checkpoint when it does not suggest.

## Entry points

- `src/shared/domain/checkpoint.ts:decideCheckpoint`, `buildCheckpointBrief`, `buildFreshSessionPrompt`, `contextPercentOf`
- `src/main/features/checkpoint/index.ts:buildCheckpointFeature`
- `src/main/features/checkpoint/application/checkpoint.service.ts:CheckpointService`
- `src/main/features/sdd/notifications/board-reconciler.ts:diffForClosures`
- `src/renderer/app/features/chat/checkpoint/checkpoint-banner.component.ts`
- `src/renderer/app/features/chat/chat-panel/chat-panel.component.ts:continueFromCheckpoint`

## IPC / MCP surface

IPC `checkpoint:decide` (project name → `{ suggest, contextPercent }`); event `checkpoint:suggested`; gateway event `checkpoint`. No MCP tool: the agent is not asked to remember anything.

## Persistence

`config.checkpoint`; each suggestion leaves one memory entry of the project. Nothing else.

## Config

`DeviaConfig.checkpoint { enabled, thresholdPercent }`, normalised by `normalizeCheckpointSettings`.

## Gotchas

- The context figure comes from the PERSISTED stats of the project's active session, which the renderer saves at the end of a turn: while an agent works inside one long turn the figure lags by that turn, so it can only UNDERestimate.
- "Continue in a fresh session" goes through the normal session reset: it stops the run in progress, EMPTIES the instruction queue and starts a clean thread (the banner says so); the old session stays in the sessions list with its whole conversation, and the decided-plan card stays in it.
- The context figure and the banner are keyed by the BASE project: in a split-pane setup a worktree pane has its own session, so the figure may describe another pane's session, and the banner appears in every pane of the project while "continue" resets only the pane where it is clicked.
- Titles of specs and tasks (written by the agent) are flattened to one line and capped at 200 characters before they enter the brief. A reset (`session:reset`) of the project drops its pending suggestion.
- A suggestion at 95% or more can only be followed by another at 100% (the 10 point margin is capped), until a drop of 15 points resets it.
- The first board `sdd` observes is only a baseline, so tasks already done at startup never suggest.
- Specs and task titles come from the agent and go into the brief; the brief is a normal user message, not a system prompt.

## Tests

`src/shared/domain/checkpoint.test.ts`, `src/main/features/checkpoint/**/*.test.ts`, `src/main/features/sdd/notifications/board-reconciler.test.ts`, `src/main/features/telegram-controller/application/checkpoint-line.test.ts` and the router cases, `src/renderer/app/features/chat/checkpoint/*.spec.ts`, the plan card, ui-tool-host and chat-panel specs.

## Unverified

- A real run: a Claude session crossing the threshold at a task close, the banner, the fresh session resuming from the board, and the plan option.
- Telegram on a phone.
- Agents other than Claude and pi report their context unevenly; their behaviour was not checked.

## Related

- [sdd.md](sdd.md), [session-stats.md](session-stats.md), [session-handoff.md](session-handoff.md), [memory.md](memory.md), [ui-tools.md](ui-tools.md), [telegram-controller.md](telegram-controller.md)
