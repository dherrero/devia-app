# Cross-agent workers

Status: implemented
Verified: d0fdbfea871e84b7dead40df431cca38034e0c08

## Purpose

Lets the agent that follows the Devia Method (the controller) hand an implementer or reviewer job of a kanban task to a different detected agent (S-56). The controller stays in charge of the loop; Devia provides the mechanics (resolution of the agent, waiting for the run, limits). Off by default: every worker is a full CLI run that spends that agent's own quota.

## Does

- Defines the roles of the method as `WorkerRole = 'implementer' | 'reviewer'` and the report contract `WorkerStatus` (`DONE`, `DONE_WITH_CONCERNS`, `NEEDS_CONTEXT`, `BLOCKED`) in `src/shared/domain/cross-agent.ts`; `parseWorkerReport` turns a worker's final text into a report and never throws (no `STATUS:` line = `BLOCKED`); `renderWorkerReport` truncates the tail at 8000 characters and says so.
- Builds the role question (`buildAssignQuestion`: `a` is the main agent, `b…` the rest) and parses the reply `1. b  2. c` in code, not with an LLM (`parseAssignReply`): no partial map, only the invalid roles come back in `retryRoles`.
- Stores which agent runs each role per project: `ProjectRecord.roleAgents` (`state.json`), set by `SetRoleAgentsUseCase` (validates role and agent, `{}` clears).
- Stores how much context each role receives per project: `ProjectRecord.workerContext` (`state.json`, omitted when empty, sanitised on load). Channels `cross-agent:roles:get|set` (bridge `workerRoles`) read and save agents and context together through `SetWorkerContextUseCase`: an invalid half saves nothing.
- Applies that context to a worker run: `workerContextLookup` (`cross-agent/index.ts`) joins `WorkerRegistry.roleOf(runKey)` with the BASE project's `workerContext`; `RunInstructionUseCase` asks once per worker run and filters kit, skills, sub-agents, skill index, memory, code graph, user MCP servers, kanban tools and the `todo` tool (`claude-runner/infrastructure/worker-context-filter.ts`). No setting, `full`, or a failing lookup leaves the run as it was. With skills limited to `project`, `devia_skill` gets the allowed folders as `--skill-only` (the kit stays whole). With memory off (or no UI tools) a native-config agent also has the Devia entry an earlier run wrote removed (`AgentRunPlan.removeMcpIds`). File and shell permissions never change. With `shortPrompt` the baseline is `buildWorkerSystemPrompt` (`claude-runner/infrastructure/system-prompt.ts`: no invitation to wait for the user) on both prompt paths and the plain-text fallback body is left out. A trimmed worker posts one chat notice with its level and what it received (`main.run.workerContext`); a full worker posts none.
- `cliOwnContext: false` sets `AgentRunPlan.blockCliOwnContext`; a mapper with `canBlockCliOwnContext` (claude, pi) then skips part of what its CLI loads by itself, and `cross-agent:roles:get` also returns those ids as `cliBlockSupport`. Claude Code (checked with 2.1.358): `--strict-mcp-config` (only Devia's `--mcp-config` servers; hooks and permission rules still apply) plus `--disable-slash-commands` (no user, project, plugin or bundled skills or commands) ONLY when there is no kit and Devia delivers the allowed skills through `devia_skill` or none are allowed (`claude/mapper.ts:skipsNativeSkills`). pi (checked with 1.12.0): `--no-skills`, which keeps Devia's explicit `--skill` paths.
- `resolveWorkerAgent` picks the agent: the project role mapping, else the effective agent of S-53. If that agent is not installed, not authenticated, unknown or not a CLI, it returns a failure with a message; it NEVER substitutes another agent. `listAvailableAgents` lists installed, authenticated CLI agents (an unknown auth state counts as usable).
- `createRunCompletion(gateway)` (`src/main/shared/run-completion.ts`) resolves `{status, finalText, error?, agentError?}` when a run key ends (`done`, `failed`, `cancelled`, `timeout`; `onTimeout` lets the caller kill the run), ignoring events of other run ids, and releases its listener on every exit. `agentError` is the message of the run's last `error` line, which can come with a clean exit (a context overflow, for example). `finalText` starts a new line after a tool call, thinking or the end of a turn (`createRunReportFold`, `src/main/shared/stream-text.ts`), so a final `STATUS:` is not glued to the previous turn.
- When the report has no `STATUS:` line and the agent reported an error, the worker is `BLOCKED` with that message (then any partial text) and it counts toward the circuit breaker; a valid `STATUS:` line wins over an earlier error. A dual reviewer in that case stays `incomplete` and shows the message. The message, and the run error of a failed run, are redacted and capped at 2000 characters (`application/agent-error-text.ts`).
- `createWorkerRegistry` (`worker-registry.ts`): global semaphore (`maxConcurrent`, not per parent), per-turn cap, depth 1 (`isWorkerRunKey`), cascade `cancelParent`, per-worker `cancel`, and a circuit breaker (3 consecutive failures of a task). A cancelled worker keeps its slot until its caller calls `release()`.
- `SpawnWorkerUseCase.execute` launches one worker and returns its report: it resolves the agent, takes a slot, creates the worker's worktree from the CONTROLLER's HEAD (`ensureWorktree(ref, head)`; never the base checkout), starts the run through `RunGateway.submit` with `runKey`, `sessionId`, `isolate`, `agentIdOverride`, waits with `RunCompletion` (timeout stops the run) and parses the `STATUS:` report. The worker inherits the controller's mode and never raises it (a plan-mode controller launches nothing). Failures are `BLOCKED` reports, not exceptions.
- A worker run key (`devia-worker:<parent>:<task>:<n>`) gets only `todo` and `skill` from the UI tools policy (`isWorker`) and skips passive memory capture (it runs under `agentIdOverride`).
- The reviewer runs in the implementer's worktree and branch under its own run key, with the range `baseSha..HEAD` in its prompt; a fix round of the implementer reuses its run key and session. A reviewer that changes the worktree is flagged and nothing is integrated.
- `integrateWorker` runs `merge --ff-only` of the worker branch into the controller's checkout and, on success, removes the worktree and branch. A worktree with uncommitted work is never removed: nothing is merged (`worker_dirty`), even when the worker committed part of it. When the controller moved on (`not_ff`) or uncommitted edits would be overwritten (`dirty`) nothing changes, the work stays on its branch and the report is downgraded to `DONE_WITH_CONCERNS` with the reason.
- Integration happens on an implementer `DONE`/`DONE_WITH_CONCERNS` when the project does not split the reviewer role, otherwise on a clean reviewer `DONE`.
- `devia_spawn_agent({ role, taskId })` (UI tool `spawn_agent`, blocking): offered only in apply/apply-yolo, to a run that is not a worker, when `crossAgent.enabled` is on, a runner exists and two or more agents are usable (`usableAgentCount`, a cached scan refreshed every 60 s and at startup). It is served by the main process (`RunInteraction.serveSpawnAgent`), not drawn as a card: it never arms the question kill timer, nudges the idle watchdog (`handle.keepAlive`) every 30 s while the worker runs, and the MCP server waits up to `defaultTimeoutSec + 120 s` (`--worker-timeout-ms`) instead of 5 minutes. Its answer is the worker's rendered report. It is also offered to remote (Telegram) runs: it needs no click.
- When the controller run ends (done or error) `cancelWorkers(parentKey)` cancels its workers.
- `buildCrossAgentFeature` (`index.ts`) composes the registry and the spawn use case from the run gateway, the detector, git and the worktree creator; it is wired in `composition-root.ts` and passed to the runner as `spawnWorker`, `usableAgentCount` and `cancelWorkers`. Limits are read from the config on every decision.
- `devia_assign_agents({ roles?, reassign? })` (UI tool `assign_agents`, blocking, plan mode only): offered when `crossAgent.enabled`, two or more agents are usable and the run is not a worker or remote. `AssignAgentsUseCase.prepare` answers straight from the project's saved map when it already covers the requested roles with usable agents (no card); otherwise it asks ONLY about what is missing or no longer usable (`reassign: true` asks about all). The desktop card (`ds-ui-assign-card`, one selector per role, first option = main agent) answers with the numbered text `1. b\n2. a`, which `finish` parses with `parseAssignReply` and saves through `SetRoleAgentsUseCase`. Choosing the main agent is saved as `main` so it is not asked again.
- Renderer surface: `worker:changed` (`{ parentKey, worker }`) on every state change (queued, running, done/failed/cancelled/timeout; rare, so not throttled) and the channels `worker:cancel` (one worker id), `worker:cancel-all` (a controller's run key) and `worker:list`, bridged as `onWorkerChanged`, `cancelWorker`, `cancelAllWorkers`, `listWorkers`. `ChatMessage.worker` carries a worker's `WorkerRun` in the thread; messages are persisted verbatim by the renderer's own save, so no second writer touches the session file.
- Worker bubbles (renderer): a worker's own run events reach the renderer keyed by its run key; `AppStateService` folds them into the controller's thread (`parseWorkerRunKey`): no `runningPaths` entry, no chat or error toast of its own. A finished worker message is HELD until the controller's own turn ends (so the thread keeps the order controller → workers) and shown by `workerMessagesFor(parentKey)` below the controller's live message; `worker:changed` patches the final state into the held or saved message. The bubble (`ds-assistant-turn`) uses the avatar letter `A` with no animation, a header `agent · role · task` + state/verdict + duration, a cancel button while queued/running (`cancelWorker`), and folds its body once finished (toggle to reopen).
- Session stats (`buildSessionStats`) add a worker message's COST to the session but never let it set the agent, model, context figure or turn count; the footer fallbacks skip worker messages too.
- Telegram (see [telegram-controller.md](telegram-controller.md)): a remote plan run gets `devia_assign_agents` too. `RunInteraction` asks through `handlers.onRemoteAssign` (no card, NO kill timer: a phone user may take long; a late reply still saves the choice while the run lives), `claude.ipc` publishes a gateway `ask` event, the router renders `renderAssignQuestionText` and answers back with `RunGateway.answerTool` → `registry.writeToolResult`. The router also turns gateway `worker` events into one end-of-worker line, and offers `/subagents` and `/killsub <id|all>`; `/stop` and `/clean` cancel the project's workers. The `powerSaveBlocker` is held while the bot is connected, so a worker batch is already covered.
- Dual review (S-69): `devia_review_dual({ taskId, baseSha? })` (UI tool `review_dual`, blocking, served by the main process like `spawn_agent`; offered in apply/apply-yolo and on remote runs, never to workers, only when `crossAgent.enabled`, the project's `dualReview.mode` is not `off` and two or more agents are usable: `shouldOfferDualReview` in `src/shared/domain/dual-review.ts`). `ReviewDualUseCase` (`application/review-dual.use-case.ts`) reviews the CONTROLLER's own commits (`base..HEAD`, base = `baseSha` or the merge-base with `origin/HEAD`/`dev`/`develop`/`main`/`master`, `application/review-base.ts`), refuses uncommitted changes (`treeIdentity` must be a clean HEAD), picks two DIFFERENT agents with `pickReviewers` (fixed reviewers, then the `reviewer` role, then agents other than the controller, the controller's own last; fewer than two distinct usable agents is `incomplete`, never an approval), takes two worker slots (it refuses up front when `maxConcurrent < 2`; the first slot is released when the second is refused), cuts ONE worktree per reviewer from the controller HEAD, runs both in parallel with the same brief (`buildDualReviewPrompt`: the range and everything in it is declared untrusted data; no mention of the other reviewer) and removes both worktrees and branches afterwards. The status of each reviewer is read by `parseDualStatus` ONLY from the LAST line of its report and only when that line ends with the nonce Devia put in THAT reviewer's prompt (a `STATUS:` line quoted from the reviewed work neither comes last nor knows the nonce; anything else is `BLOCKED`). The explicit `baseSha` may widen the range but never narrow it (it must be an ancestor of HEAD and of the default merge-base), an empty range is refused, and the receipt records `base` and `commitCount`; the default base prefers `origin/*` refs over local branches the author could move. Both reviewers are untrusted when the controller checkout or any ref other than `devia/session-*` changed while they ran (`guard`). Reviewer summaries are redacted (`src/main/shared/redact-secrets.ts`) and capped at 2000 characters before they are stored or returned; a reviewer worktree that already existed is neither used nor removed; the second slot is awaited at most 60 s, then both are released (no hold-and-wait between concurrent reviews). The verdict is `combineVerdicts` over those statuses: `approved` only if both `DONE` and trusted; `concerns` if one is `DONE_WITH_CONCERNS`; everything else (`NEEDS_CONTEXT`, `BLOCKED`, a failed/timed-out run, or a reviewer that changed its worktree) is `incomplete`. A receipt (`DualReviewReceipt`: the reviewed identity, each reviewer's agent/status/trust, the verdict) is written on the kanban task through `ReviewReceiptSink` and shown in the task detail.
- Per project: `ProjectRecord.dualReview` (`{ mode: 'off' | 'sensitive' | 'always', reviewers?: string[] }`, default `sensitive`, persisted in `state.json` only when it differs from the default), channels `cross-agent:dual-review:get|set`, bridge `dualReview`, a control in Settings › Execution › Cross-agent (`ds-settings-dual-review-section`), applied immediately.
- Config `DeviaConfig.crossAgent` (`enabled` false, `maxConcurrent` 3 up to 8, `maxPerTurn` 8, `defaultTimeoutSec` 1800) with a block in Settings › Execution.

## Does NOT

- Does NOT block anything a CLI loads by itself for agents other than claude and pi.
- Does NOT block, for pi, the MCP servers of its own `mcp.json` (`--no-mcp` would drop Devia's too), nor its extensions, prompt templates or context files.
- Does NOT block, for Claude Code, native skills while the method kit is on (`--disable-slash-commands` removes the kit's skills too), nor plugins and their hooks; under an enterprise MCP policy foreign MCP servers stay.
- Does NOT stop either CLI from reading `AGENTS.md`/`CLAUDE.md`, nor touch settings sources, permission rules or credentials.
- Does NOT filter, through the per-role MCP server choice, the servers a CLI loads by itself: with `cliOwnContext` off they are all skipped (Claude) or all kept (pi).
- Does NOT filter the user's own MCP servers for native-config agents: they read them from their own files.
- Does NOT keep the trimming after an app restart: a resumed worker gets full context.
- Does NOT scope a grok worker's kanban allowlist: it is written to grok's shared global config (`~/.grok/user-settings.json`).
- Does NOT approve with a single review: fewer than two different usable agents is `incomplete`, and so is any reviewer that fails, times out, is blocked or changed its worktree (S-69).

- Does NOT edit a progress message in place on Telegram (the client cannot edit messages): a worker gets one line when it ends (`devia_assign_agents` is not offered to remote runs yet): later tasks of S-56.
- Does NOT keep the implementer record across an app restart (in memory): a reviewer after a restart is told to dispatch the implementer again.
- Does NOT aggregate the workers' cost into the parent session stats yet.
- Does NOT use `explainError` for the failure messages: S-54 is not on `dev` yet, so they are plain strings.
- Does NOT pick an agent by strength: the mapping is the user's choice.

## Entry points

- `src/main/features/cross-agent/application/resolve-worker-agent.ts:resolveWorkerAgent`
- `src/main/features/cross-agent/application/set-role-agents.use-case.ts:SetRoleAgentsUseCase`
- `src/main/features/cross-agent/application/spawn-worker.use-case.ts:SpawnWorkerUseCase`
- `src/main/features/cross-agent/application/worker-registry.ts:createWorkerRegistry`
- `src/main/features/cross-agent/application/integrate-worker.ts:integrateWorker`
- `src/main/features/cross-agent/application/worker-prompt.ts:buildWorkerPrompt`
- `src/main/shared/run-completion.ts:createRunCompletion`
- `src/main/shared/ports/run-completion.port.ts:RunCompletion`
- `src/shared/domain/cross-agent.ts` (roles, report, assignment question/reply)
- `src/shared/domain/cross-agent-config.ts:normalizeCrossAgentConfig`
- `src/renderer/app/features/settings/settings-modal/components/settings-execution-section/` (cross-agent block)

## IPC / MCP surface

IPC: `worker:changed` (event), `worker:cancel`, `worker:cancel-all`, `worker:list` (`src/shared/contracts/ipc-channels.ts`).

MCP tools `devia_spawn_agent` and `devia_assign_agents` of the `devia-ui` server (`src/main/features/ui-tools/mcp-server/tool-registry.ts`). 

## Persistence

- `~/.devia-app/state.json` → `projects[<project>].roleAgents` (`{ implementer?: agentId, reviewer?: agentId }`; omitted when empty; unknown roles and non-string values are dropped on load).
- `~/.devia-app/devia-app.config.json` → `crossAgent`.

## Config

`DeviaConfig.crossAgent` (`src/shared/domain/config.ts`): `enabled`, `maxConcurrent`, `maxPerTurn`, `defaultTimeoutSec`. Invalid values fall back to the defaults; `maxConcurrent` is capped at 8. The block is optional in the type; read it through `normalizeCrossAgentConfig`.

## Gotchas

- `foldAssistantText` lives in `src/main/shared/stream-text.ts` so features do not import each other; `telegram-controller/application/stream-text.ts` only re-exports it. It only appends deltas (the Telegram reply); worker reports use `createRunReportFold` of the same file, which also separates turns.
- A turn that stops with `max_tokens` or `pause_turn` is not separated: it goes on in the next message.
- Gateway events carry `project: runKey ?? projectName`, so completion is keyed by run key. An `end` with no previous `start` (busy, early exit) resolves as `failed`.
- A worker run's own events (`process:start`, `claude:output`, `process:end`) reach the renderer keyed by its worker run key, exactly like any run; the renderer must fold them into the controller's thread instead of leaving a ghost session state (T11).
- `RunGateway.submit` accepts `runKey`, `sessionId`, `isolate` and `agentIdOverride` (forwarded by `claude.ipc.ts` to `submitInstruction`); a worker is submitted with origin `renderer`, there is no `subagent` origin: the run key identifies it.
- The runner's own worktree ensure uses `worktreeBaseRef` (default branch) and silently falls back to the base checkout, so the worker's worktree is created explicitly first.
- The idle watchdog of the launcher (5 minutes without stdout/stderr) would kill a controller that waits on a worker, hence `keepAlive`; a controller that is not waiting through this tool is still subject to it.
- A role absent from `roleAgents` has never been asked about; `main` means it was asked and kept with the main (effective) agent. Both resolve to the effective agent, but only `main` stops the question from being asked again (`isRoleSplit` is false for both).

## Known limits

- A worker inherits the controller's mode and cannot raise it. In `apply`, Claude runs with `acceptEdits` and cannot execute Bash headless (see `docs/features/run-modes.md`), so a Claude worker in `apply` can edit but probably not commit or run tests: use `apply-yolo` for the controller when a Claude worker must do that. Other agents differ; check [run-modes.md](run-modes.md).
- The implementer record (worktree, session, base commit) is per project + task and lives in memory: two controller panes of one project working on the same task id would share it, and a restart forgets it (the startup sweep removes clean leftover worktree directories; committed work stays on its `devia/session-*` branch and uncommitted work stays in its folder).
- Branches `devia/session-*` of workers that were never integrated are not deleted automatically.
- Dual review (S-69): reviewers run in the controller's own `mode` (not sandboxed): one can in principle write to ignored files or the shared object database, which `guard` only partly detects; the reviewer CLIs may load author-controlled project files (`AGENTS.md`, `.claude/settings.json`, `.mcp.json`) from the reviewed worktree, which Devia cannot switch off per agent; the per-trigger lines the prompt asks for are not parsed into the verdict; `crossAgentDualReviewSet` creates a registry entry for any project string it is given; the receipt is NOT a closing gate (`kanban_close_task` does not require it); fixing what `concerns` raised is the controller's job; only two reviewers; each review spends the quota of two agents and its cost is not added to the session; with the project mode `sensitive` it is the AGENT that decides the tier (the protocol tells it when to call the tool), Devia does not classify the change in code; a reviewer whose agent is fixed in Settings but later unusable is silently replaced by an automatic one.

## Unverified

- UNVERIFIED: dual review (S-69) has only been exercised with fakes: no real run with two agents of different vendors, no Telegram run, and the cleanup of the two worktrees after a real cancel has not been checked by hand.
- UNVERIFIED: a real worker end to end with real CLIs (for example Claude controller → pi implementer → opencode reviewer). Everything above is covered by unit tests with doubles and by a real git repository for the integration, but no run with real agents has been done.
- UNVERIFIED: `cliOwnContext` blocking in a real model run. It was checked without model calls: Claude's `init` event against an unreachable API endpoint and pi's RPC `get_commands` and `/mcp`, both with a throwaway config directory.
- UNVERIFIED: that a worker obeys `buildWorkerPrompt` when the Devia Method kit is on (the kit bootstrap tells agents to brainstorm first; the worker brief forbids it).
- UNVERIFIED: fix rounds on `replay` agents (gemini, opencode): a worker run has no saved session, so the follow-up prompt only points at the task's latest comments.
- UNVERIFIED: the Telegram flow on a real device and the desktop card on screen.
- UNVERIFIED: the `A` bubble and the S-55 tool-group edits merge cleanly in `assistant-turn.component.html/.scss`.

## Tests

`src/shared/domain/cross-agent.test.ts`, `command-router.test.ts` (assignment and workers), `claude.ipc.test.ts`, `app-state.workers.spec.ts`, `worker-bubble.spec.ts`, `assign-agents.use-case.test.ts`, `ui-assign-card.component.spec.ts`, `cross-agent-config.test.ts`, `src/main/shared/run-completion.test.ts`, `src/main/features/cross-agent/application/*.test.ts`, `src/main/features/workspace/infrastructure/fs-config-repository.cross-agent.test.ts`, `src/main/shared/persistence/fs-state-store.test.ts`. `worker-registry.test.ts`, `spawn-worker.use-case.test.ts`, `integrate-worker.test.ts` (real git repo), `worker-prompt.test.ts`. Not covered yet: a real worker run end to end (T13), the tools and the UI.

## Related

[run-modes.md](run-modes.md), [git.md](git.md), [settings.md](settings.md), [starter-kits.md](starter-kits.md)
