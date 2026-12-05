# Guards

Status: in progress (engine, settings, run hook, thread message and Telegram line done; final docs and review pending in S-71)
Verified: not yet

## Purpose

Detect risky tool calls an agent emits (a destructive shell command, a force-push, a hard reset, a write to a secret file) and warn the user or stop the run (S-71). Devia sees every tool call of every agent at one point, so the check is agent-agnostic. It is a detector, not a sandbox: it runs after the agent emitted the call.

## Does

- Normalises a tool call of any agent to a kind (`shell`, `file_write`, `file_read`, `other`) in `src/shared/domain/guards.ts:normalizeToolCall`; unknown tools are `other` and never match.
- Built-in rules (`BUILTIN_GUARDS`: `destructive-shell`, `force-push`, `hard-reset`, `secret-file-write`) plus the opt-in `edit-without-read`, each with its own on/off and `warn`|`stop` action (`DeviaConfig.guards`, block in Settings › Execution).
- `GuardService` (`src/main/features/guards/application/guard.service.ts`) implements the `ToolGuard` port: it judges each new `tool_use` at the runner core's single point (`run-instruction.use-case.ts`, right after the audit entry), keeps per-run state (loaded project rules, files read), reads the settings on every call, writes an audit entry `guard:<ruleId>` with no content and tells its listeners. A `stop` hit makes the core kill the run once with `cancelReason: 'guard'` (no Retry button: retrying would repeat the call).
- Surfaces: the renderer appends one system message to the thread of the run (`AppStateService`, `app_state.guard_*`), at most three per (run, rule) and then one "repeats" line; a stop is never capped. Telegram (`telegram-controller/application/guard-line.ts`, branch in `command-router.ts`): one Spanish line per hit, only to the chat that drives the project, same cap per (run, rule), text from rule files stripped of Markdown characters.
- Project rules: `<project>/.devia/guards/*.md` (`guard-file.ts:parseGuardFile`, `fs-guard-rules.ts:loadProjectGuards`); they can only add rules or raise a built-in to `stop`, never weaken one.

## Does NOT

- Does NOT prevent the call: it detects it after the agent emitted it.
- Does NOT sandbox anything, and a determined agent can evade a pattern.

## Entry points

- `src/shared/domain/guards.ts:evaluateGuards`, `mergeRules`, `normalizeGuardSettings`
- `src/shared/domain/guard-file.ts:parseGuardFile`
- `src/main/features/guards/infrastructure/fs-guard-rules.ts:loadProjectGuards`
- `src/main/features/guards/index.ts:buildGuardsFeature`, `src/main/shared/ports/tool-guard.port.ts:ToolGuard`

## IPC / MCP surface

Renderer event `guard:triggered` (`GuardTriggeredEvent`: ids, the rule's own description, never the command or the path) and gateway event `guard` for the Telegram relay. No IPC channel and no MCP tool.

## Persistence

`guards` in `~/.devia/config.json` (normalised on load; a partial set merges per rule). Project rules live in the project's `.devia/guards/`.

## Config

`DeviaConfig.guards { enabled, rules: { <id>: { enabled, action } } }`, normalised by `normalizeGuardSettings` (unknown ids dropped, missing rules filled with their defaults).

## Gotchas

- Everything an agent writes is hostile input to the patterns: they are length-capped, vetted by `isSafePattern` (no back-references, no repeated group with a quantifier or alternation) and the judged text is truncated.
- Project rule files are read with no symlinks, at most 20 files of 8 KiB; an invalid file is reported by name and reason only, never by content.

## Tests

`src/shared/domain/guards.test.ts`, `guard.service.test.ts`, `index.test.ts`, the guards cases of `run-instruction.use-case.test.ts`, `guard-file.test.ts`, `src/main/features/guards/infrastructure/fs-guard-rules.test.ts`, `fs-config-repository.guards.test.ts`, the `patchGuards` cases of the execution section utils spec.

## Unverified

- Everything with a real agent: only fakes were used for the run hook.

## Related

- [security.md](security.md), [settings.md](settings.md), [checkpoint.md](checkpoint.md)
