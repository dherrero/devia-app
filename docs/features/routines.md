# Routines

Status: implemented
Verified: 33c94c7955096a54036f52980fc960488ea91fa4

## Purpose

Lets the user schedule AI work that Devia launches by itself: a free prompt, or a cycle over a reusable kanban spec. Triggered by a scheduler in the main process while the app is open.

## Does

- `RoutineScheduler` (`src/main/features/routines/application/routine-scheduler.ts`) ticks every 60 s, picks the due routines with `selectDue`, advances `nextRunAt` first (a missed backlog never fires as a burst) and hands each to the executor. The clock waits for the renderer: nothing is launched (no startup recovery, no tick) until the renderer's first `routines:list` call, or `RENDERER_READY_FALLBACK_MS` (20 s) after `onReady`; `runNow` is a user action and does not wait.
- At startup it marks runs left `running`/`waiting` by the previous process as `interrupted`, then recovers at most ONE run per routine, and only if it came due less than `CATCHUP_GRACE_MS` (6 h) ago; older ones are recorded as `skipped` (note `late`).
- **A routine never competes with the user's session.** Each run lives under its own identity, `runKey = routine:<routineId>:<runId>` (`routineRunKey`/`parseRoutineRunKey`), and a fresh `sessionId`. It never resets, reads or waits for the project's own session, so the user working in that project (or another routine) never blocks it. The only refusal is the SAME routine still running (`skipped`, note `busy`). Routines of one project run in parallel.
- `RoutineRunner` (`src/main/features/routines/application/routine-runner.ts`) submits through `RunGateway` with mode `apply-yolo`, origin `remote` (an unanswered question is auto-answered instead of hanging), the run's `runKey`/`sessionId` and the routine's agent as `agentIdOverride`, listens to the end events of that key, and calls `release(runKey)` at the end so the registry record of the run does not pile up in `state.json`.
- Prompt action: one turn. Kanban action: the code validates the board (`validateStart`: first task `todo`, the rest `backlog`), submits the kickoff prompt, and after every turn reads the board: open tasks → continue; a blocked task → run `waiting`; everything done → `completed`.
- A `completed` kanban run of a recurring schedule (`kind !== 'once'`) resets the cycle in code (`resetCycle`: finished tasks back to `backlog`, the first one to `todo`) as soon as the AGENT's work is done, before any PR step, so a failing PR never leaves the board stuck.
- Limits per run: `MAX_TURNS` (30) and `MAX_RUN_MS` (4 h); reaching either ends the run `incomplete` and does not reset the board.
- Schedules (`src/shared/domain/routine-schedule.ts`): once, daily, weekly, every N hours, and a 5-field cron expression, in local time.
- Persisted atomically (temp + fsync + rename) by `FsRoutineStore`; the last 50 runs per routine are kept.
- **The run is a background session.** Before the first turn the runner registers an empty session under the BASE project, tagged `routine: { id, name, runId }` (`RoutineSessions.register`), so it is listed from the first moment, and it is never the project's active session. The chat itself is built and saved by the renderer: `RoutineRunsService` receives `routines:run-started` (sent BEFORE the first submit), calls `AppStateService.registerBackgroundSession` (history persists under (base project, session id) through `chats:save-as`, as for a split pane) and shows ONE 5 s info toast "Running routine X, scheduled for project Y"; on `routines:run-ended` it calls `finalizeBackgroundSession` (immediate final save, frees the key). A background run never marks the project as running and shows no "process finished" toast. `routines:active-runs` lets a reloaded renderer re-register runs still alive.
- **Silent.** The Telegram router ignores every event whose key is a routine key (no mirror, cards or lines) and the OS "run finished" notification is skipped; the in-app start toast is the only notice.
- The session card in the sidebar shows the routines icon at the far right of its second row (`RoutineSessionBadgeComponent`); while the run is alive the card cannot be opened (two writers on one file) and says so.
- **Optional git worktree** (`Routine.isolate`, a checkbox, checked by default for new routines; routines saved before it have none and keep running in the project checkout). With it, the worktree is created BEFORE anything else exists for the run (`RoutineWorktrees.prepare`, adapter `src/main/shell/routine-worktrees.ts`); if git cannot create it (not a repo, no commits) the run fails with a clear note and NEVER falls back to the checkout. The run executes in it (`isolate: true` on the submit); kanban and memory stay on the base checkout. After the run (`finish`): an untouched worktree is removed with its branch; one with work is kept, uncommitted work is first snapshotted as a commit on the branch (a restart sweeps worktree folders, the branch survives), and the history shows the branch. When git cannot tell what happened, nothing is deleted.
- **Optional "open a PR when finished and clean the worktree"** (`Routine.openPr`, only with the worktree; checkbox default off). Done in code, not by the model (`finalizeWorktree`, `src/main/features/routines/application/worktree-finalizer.ts`, over the `RoutineGit` port, adapter `infrastructure/cli-routine-git.ts`: `execFile` with argument arrays, timeouts, `GIT_TERMINAL_PROMPT=0`, output bounded and redacted): clean and no commits ⇒ remove; otherwise `git add -A && git commit` (NEVER `--no-verify`), `git push -u origin <branch>`, `gh pr create`, and ONLY when the PR URL came back the worktree and its local branch are removed. A commit that fails (a hook) or a push rejected by a hook triggers up to `MAX_REPAIR_ROUNDS` (2) automatic follow-up turns in the SAME routine session asking the agent to review what failed (the error output is fenced data; it is told not to commit, push or open the PR), after which the code retries. No remote, bad credentials, `gh` missing/not logged in, or exhausted repairs end the run `failed` with the stage and reason, and the worktree and branch are KEPT (named in the history). A PR is only opened when the agent's work `completed`. The run records `prUrl`, shown as a link.
- The panel is scoped to the ACTIVE project: no project picker, the form creates for the active project and the list shows only its routines (`RoutinesStateService.projectRoutines`); switching project clears the selection and closes the form. Routines of other projects stay stored and reappear when that project is opened.
- Active routines are counted per project (`activeCountByProject`, paused ones do not count) and shown as a number badge (`RoutinesBadgeComponent`) on the rail icon of the active project, and nowhere else (the left sidebar rows, pinned or list, do not carry it); nothing at 0.
- A paused routine (`enabled: false`) never runs: the scheduler ignores it, it has no `nextRunAt`, and "Run now" is refused with reason `disabled` (the button is disabled and the list shows a "Paused" chip).
- **Agents manage routines (S-96).** The `devia_routines` tool of `devia-ui` (ops `list`, `create`, `update`, `set_enabled`, `delete`, `runs`) is served by the main process (`createAgentRoutines`, `src/main/features/routines/application/agent-routines.ts`) over the same handlers as the panel, so it inherits their validation and the `routines:changed` push. Rules, all enforced in the main process (`domain/agent-routine-policy.ts`), never in the MCP: only the session's project (the runner binds it; any project the agent passes is ignored); a routine run (`routine:<id>:<run>` key) cannot write routines, and the tool is not even offered to it; at most 10 routines created by agents per project (`MAX_AGENT_ROUTINES_PER_PROJECT`); two consecutive runs at least 1 hour apart (`MIN_GAP_MS`, so a cron every minute is refused); `openPr` is refused (the tool schema does not even offer it; `isolate` is allowed); agents change, enable/disable and delete only routines they created (`Routine.createdBy: 'agent'`, stamped by the main process only: the renderer save path never sets it and an edit keeps it); routines of the user show in `list` as `editable: false`. The panel marks agent-created routines with a chip. There is no `run_now` for agents. Offered only in apply and apply-yolo desktop runs (`canManageRoutines`), never in plan, remote runs or workers.
- Routines follow their project: moving or renaming a project/folder rewrites `Routine.project` (`RoutineProjectLifecycle.projectMoved`), trashing it deletes its routines and runs (`projectTrashed`); both match the project and every `project/…` descendant.
- A one-off schedule that has already fired does not count as "stopped" for the run it just started.

## Does NOT

- Does NOT run while the app is closed or the machine is asleep; it only recovers at the next start (within the grace). [keep-awake](keep-awake.md) holds back idle sleep while there is scheduled work.
- Does NOT reuse sessions: every run starts a fresh one, and never touches the project's own session.
- Does NOT notify through Telegram or the OS.
- Does NOT open a PR for a run that did not complete, and never deletes a worktree it could not prove empty or published.
- Does NOT ask for permissions: runs are always yolo, unattended.
- Does NOT react to events (PR opened, webhook).
- Does NOT let an agent change routines the user created, open pull requests from an agent-created routine, run one on demand, or manage routines of another project.

## Entry points

- `src/main/features/routines/index.ts:buildRoutinesFeature` — wiring, store decorator that pushes `routines:changed`
- `src/main/features/routines/application/routine-scheduler.ts:RoutineScheduler`
- `src/main/features/routines/application/routine-runner.ts:RoutineRunner`
- `src/main/features/routines/application/worktree-finalizer.ts:finalizeWorktree` — deterministic commit/push/PR/cleanup and the repair prompt
- `src/main/features/routines/domain/git-ports.ts:RoutineGit` and `src/main/features/routines/infrastructure/cli-routine-git.ts` — the git/gh operations and their adapter
- `src/main/shell/routine-worktrees.ts:createRoutineWorktrees` — worktree prepare/finish over the git feature
- `src/main/shared/ports/routine-sessions.port.ts:RoutineSessions` and `src/main/shared/ports/routine-worktrees.port.ts:RoutineWorktrees` — what the runner needs from sessions and git
- `src/renderer/app/features/routines/services/routine-runs.service.ts:RoutineRunsService` — registers/finalizes the background session, the 5 s toast
- `src/renderer/app/features/routines/components/routine-session-badge/routine-session-badge.component.ts` — the icon on the session card
- `src/main/features/routines/domain/board-cycle.ts` — cycle rules (pure)
- `src/main/features/routines/ipc/routines.ipc.ts:createRoutinesHandlers` — validation and CRUD
- `src/main/features/routines/application/agent-routines.ts:createAgentRoutines` and `domain/agent-routine-policy.ts` — what agents may do with routines (S-96)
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

- MCP: `devia_routines` (S-96, `devia-ui`, blocking, served by the main process; see above).
- `routines:list`, `routines:save`, `routines:delete`, `routines:set-enabled`, `routines:run-now` (refusal reasons `not_found`, `disabled`, `busy`), `routines:runs`, `routines:active-runs`, `routines:changed`, `routines:run-started`, `routines:run-ended`.

## Persistence

`~/.devia-app/routines.json` (routines and run history).

## Config

None.

## Gotchas

- The chat of a routine is built by the RENDERER, so a routine cannot run before it is listening; that is why the scheduler waits for the first `routines:list` (or 20 s).
- A run submitted with its own `runKey` must send its `queue:dispatched` user bubble to that key, not to the base project (`claude.ipc.ts`), or the routine prompt lands in the user's chat.
- `finish` snapshots uncommitted work as a commit, so it lives on the branch and not only in the folder. The commit is asynchronous with the same long timeout as the PR flow, so slow hooks do not freeze the app, and the run stays open until it ends. If it fails, the worktree is kept and the run note says the changes are only there; the startup sweep never removes a worktree with uncommitted work.
- A PR needs the `gh` CLI logged in and a GitHub `origin`; the PR targets the repository's default branch.
- A worktree that will be removed after the PR is not stamped on the session (`workdir`/`worktreeBranch` are only sent for kept worktrees).
- The agent edits `kanban.json` from the MCP server process, so `SddBoardAccess` invalidates the store cache before every read.
- A `waiting` run releases the routine: the next occurrence will fail validation until the user unblocks or resets the board, which is reported in the run note.
- The routines feature is built before the feature array in `composition-root.ts` so the workspace can receive its `lifecycle`.
- Features never import each other: the routines feature receives the board and the run gateway as ports from `composition-root.ts`.

## Tests

`src/main/features/routines/**/*.test.ts`, `src/shared/domain/routine-schedule.test.ts`, `src/renderer/app/features/routines/**/*.spec.ts`.

## Related

[sdd.md](sdd.md), [claude-runner.md](claude-runner.md), [auto-continue.md](auto-continue.md), [run-modes.md](run-modes.md)
