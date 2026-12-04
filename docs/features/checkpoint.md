# Checkpoints

Status: partial (domain, settings and service; wiring, banner and Telegram line are in progress)
Verified: UNVERIFIED

## Purpose

At the natural boundaries of the kanban (a task closed, a plan approved, a spec finished) Devia suggests a clean cut when the context is heavy, saves a checkpoint and offers to continue in a fresh session (S-70).

## Does

- `src/shared/domain/checkpoint.ts`: `decideCheckpoint` (a finished spec always suggests; a task or a plan suggests from `thresholdPercent`, never when the context is unknown, and not again until 10 more points), `buildCheckpointBrief`, `buildFreshSessionPrompt`, `normalizeCheckpointSettings`.
- `src/main/features/checkpoint/application/checkpoint.service.ts:CheckpointService`: `taskClosed` decides, saves the brief only when it suggests and notifies listeners; `decideForPlan` answers the plan card without saving anything. Settings are read on every call.
- `src/main/features/sdd/notifications/board-reconciler.ts:diffForClosures`: the tasks that became done between two observed boards, with the open tasks of their spec; `sdd.ipc.ts` reports them to the bound `BoardTransitionSink`.
- Config `DeviaConfig.checkpoint` (`enabled` true, `thresholdPercent` 50, clamped 10..95) with a block in Settings › Execution.

## Does NOT

- Does NOT compact or restart anything by itself.
- Does NOT guess the context: an agent that does not report it only gets the suggestion when a spec is finished.
- Does NOT keep its suggestion state across a restart.

## Entry points

- `src/main/features/checkpoint/index.ts:buildCheckpointFeature`
- `src/main/features/checkpoint/application/checkpoint.service.ts:CheckpointService`
- `src/shared/domain/checkpoint.ts:decideCheckpoint`

## IPC / MCP surface

None yet.

## Persistence

`config.checkpoint`; the checkpoint itself is a memory entry of the project.

## Config

`DeviaConfig.checkpoint`.

## Gotchas

- The first board `sdd` observes is only a baseline: tasks already done then are not closures.

## Tests

`src/shared/domain/checkpoint.test.ts`, `src/main/features/checkpoint/application/checkpoint.service.test.ts`, `src/main/features/sdd/notifications/board-reconciler.test.ts`.

## Related

- [sdd.md](sdd.md), [session-stats.md](session-stats.md), [session-handoff.md](session-handoff.md), [memory.md](memory.md)
