# Routines

Status: implemented
Verified: 33c94c7955096a54036f52980fc960488ea91fa4

## Purpose

Lets the user schedule AI work that Devia launches by itself: a free prompt, or a cycle over a reusable kanban spec. Triggered by a scheduler in the main process while the app is open.

## Does

- `RoutineScheduler` (`src/main/features/routines/application/routine-scheduler.ts`) ticks every 60 s, picks the due routines with `selectDue`, advances `nextRunAt` first (a missed backlog never fires as a burst) and hands each to the executor.
- At startup it marks runs left `running`/`waiting` by the previous process as `interrupted`, then recovers at most ONE run per routine, and only if it came due less than `CATCHUP_GRACE_MS` (6 h) ago; older ones are recorded as `skipped` (note `late`).
- A routine whose previous run is still alive is recorded as `skipped` (note `busy`); so is a run whose project is already running a turn (note `project-busy`).
- `RoutineRunner` (`src/main/features/routines/application/routine-runner.ts`) resets the project session, then submits through `RunGateway` with mode `apply-yolo`, origin `remote` (so an unanswered question is auto-answered instead of hanging) and the routine's agent as `agentIdOverride`.
- Prompt action: one turn. Kanban action: the code validates the board (`validateStart`: first task `todo`, the rest `backlog`), submits the kickoff prompt, and after every turn reads the board: open tasks → continue; a blocked task → run `waiting`; everything done → `completed`.
- A `completed` kanban run of a recurring schedule (`kind !== 'once'`) resets the cycle in code (`resetCycle`: finished tasks back to `backlog`, the first one to `todo`).
- Limits per run: `MAX_TURNS` (30) and `MAX_RUN_MS` (4 h); reaching either ends the run `incomplete` and does not reset the board.
- Schedules (`src/shared/domain/routine-schedule.ts`): once, daily, weekly, every N hours, and a 5-field cron expression, in local time.
- Persisted atomically (temp + fsync + rename) by `FsRoutineStore`; the last 50 runs per routine are kept.
- The panel is scoped to the ACTIVE project: no project picker, the form creates for the active project and the list shows only its routines (`RoutinesStateService.projectRoutines`); switching project clears the selection and closes the form. Routines of other projects stay stored and reappear when that project is opened.
- Active routines are counted per project (`activeCountByProject`, paused ones do not count) and shown as a number badge (`RoutinesBadgeComponent`) on the sidebar rows (pinned and list) and on the rail icon for the active project; nothing at 0.
- A paused routine (`enabled: false`) never runs: the scheduler ignores it, it has no `nextRunAt`, and "Run now" is refused with reason `disabled` (the button is disabled and the list shows a "Paused" chip).
- Routines follow their project: moving or renaming a project/folder rewrites `Routine.project` (`RoutineProjectLifecycle.projectMoved`), trashing it deletes its routines and runs (`projectTrashed`); both match the project and every `project/…` descendant.

## Does NOT

- Does NOT run while the app is closed or the machine is asleep; it only recovers at the next start (within the grace).
- Does NOT reuse sessions: every run starts a fresh one.
- Does NOT ask for permissions: runs are always yolo, unattended.
- Does NOT react to events (PR opened, webhook).

## Entry points

- `src/main/features/routines/index.ts:buildRoutinesFeature` — wiring, store decorator that pushes `routines:changed`
- `src/main/features/routines/application/routine-scheduler.ts:RoutineScheduler`
- `src/main/features/routines/application/routine-runner.ts:RoutineRunner`
- `src/main/features/routines/domain/board-cycle.ts` — cycle rules (pure)
- `src/main/features/routines/ipc/routines.ipc.ts:createRoutinesHandlers` — validation and CRUD
- `src/shared/domain/routine.ts` — types and limits
- `src/main/shared/ports/routine-project-lifecycle.port.ts:RoutineProjectLifecycle` — workspace → routines notification (move/rename/trash)
- `src/main/features/routines/application/project-lifecycle.ts:createRoutineLifecycle`
- `src/renderer/app/features/routines/components/routines-badge/routines-badge.component.ts` — active-routine count badge (sidebar, rail)
- `src/renderer/app/features/routines/routines-page.component.ts` — `/routines` screen (list, detail, history)
- `src/renderer/app/features/routines/components/routine-form/routine-form.component.ts` — create / edit form with the next-runs preview and the yolo acknowledgement
- `src/renderer/app/features/routines/services/routines-state.service.ts` — renderer state, refreshed on `routines:changed`
- `src/renderer/app/layout/right-rail/right-rail.component.ts:openRoutines` — the rail button
- `src/main/features/sdd/index.ts:SddBoardAccess` — fresh board reads and moves for routines

## IPC / MCP surface

- `routines:list`, `routines:save`, `routines:delete`, `routines:set-enabled`, `routines:run-now` (refusal reasons `not_found`, `disabled`, `busy`), `routines:runs`, `routines:changed`.

## Persistence

`~/.devia-app/routines.json` (routines and run history).

## Config

None.

## Gotchas

- The agent edits `kanban.json` from the MCP server process, so `SddBoardAccess` invalidates the store cache before every read.
- A `waiting` run releases the routine: the next occurrence will fail validation until the user unblocks or resets the board, which is reported in the run note.
- The routines feature is built before the feature array in `composition-root.ts` so the workspace can receive its `lifecycle`.
- Features never import each other: the routines feature receives the board and the run gateway as ports from `composition-root.ts`.

## Tests

`src/main/features/routines/**/*.test.ts`, `src/shared/domain/routine-schedule.test.ts`, `src/renderer/app/features/routines/**/*.spec.ts`.

## Related

[sdd.md](sdd.md), [claude-runner.md](claude-runner.md), [auto-continue.md](auto-continue.md), [run-modes.md](run-modes.md)
