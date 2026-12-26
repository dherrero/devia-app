# Guards

Status: implemented (rule engine, settings, run hook, thread message and Telegram line; only tested with fakes, never with a real agent)
Verified: b3d898ddabd42cb94fee91e1429479e97cdac881

## Purpose

Detect risky tool calls an agent emits (a destructive shell command, a force-push, a hard reset, a write to a secret file) and warn the user or stop the run (S-71). Devia sees the tool calls of EVERY agent at one point of the runner core, so the check is agent-agnostic. It is a detector, not a sandbox: it runs after the agent emitted the call, which may already have run.

## Does

- Normalises a tool call of any agent to a kind (`shell`, `file_write`, `file_read`, `other`) in `src/shared/domain/guards.ts:normalizeToolCall`. Tool names are matched case-insensitively. For Claude, pi and opencode the known names (`Bash`, `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `Read`) are exact (`heuristic: false`); for every other agent the call is recognised by a generic name table and flagged `heuristic: true`. `mcp__*` tools, unknown names and malformed inputs are `other` and never match.
- Built-in rules (`BUILTIN_GUARDS`): `destructive-shell` (a recursive force delete of the root, home, a wildcard or the parent folder), `force-push` (not `--force-with-lease`), `hard-reset` (`git reset --hard`), `secret-file-write` (`.env`, keys). Plus the opt-in `edit-without-read` (the first write of a file the run never read). Each has its own on/off and `warn`|`stop` action (`DeviaConfig.guards`, block in Settings › Execution; `edit-without-read` is off by default; a master switch turns everything off).
- `GuardService` (`src/main/features/guards/application/guard.service.ts`) implements the `ToolGuard` port (`src/main/shared/ports/tool-guard.port.ts`): it judges each new `tool_use` at the runner core's single point (`run-instruction.use-case.ts`, right after the audit entry), keeps per-run state (project rules loaded once per run, files read), reads the settings on every call (a change applies to the next call), writes an audit entry `guard:<ruleId>` with no content and tells its listeners. A `stop` hit makes the core kill the run once with `cancelReason: 'guard'` (no Retry button, because retrying would repeat the call); after a stop the core does not judge further calls of that run.
- Project rules: `<project>/.devia/guards/*.md` (`guard-file.ts:parseGuardFile`, `fs-guard-rules.ts:loadProjectGuards`). A file has a frontmatter with exactly `id` (`^[a-z0-9][a-z0-9-]{0,47}$`), `kind` (`shell`|`file_write`), `action` (`warn`|`stop`) and `pattern` (a regex, at most 200 characters, vetted by `isSafePattern`: it compiles, has no back-reference, no repeated group (`*`, `+`, `{n}`, `{n,}`, `{n,m}`) holding a variable quantifier or an alternation, at most 2 unbounded quantifiers and 12 optional ones; a rule that fails is dropped); the body is the description (control characters removed, at most 300 characters). Precedence (`mergeRules`): a project rule can ADD a rule or raise a built-in to `stop`; it can never change a built-in's pattern, lower its action or disable it, and a built-in the user disabled stays disabled. Duplicate, unsafe or reserved ids are dropped.
- Surfaces: the renderer appends one system message to the thread of the run (`AppStateService`, keys `app_state.guard_*`), at most three per (run, rule) and then one "repeats" line (a stop is never capped). Telegram (`telegram-controller/application/guard-line.ts`, branch in `command-router.ts`): one Spanish line per hit, only to the chat that drives the project, same cap per (run, rule), text stripped of Markdown characters.
- What is logged: the audit entry has the tool name `guard:<ruleId>`, agent, project, run id; the renderer event, the gateway event and the Telegram line carry rule id, action, tool name, kind and the rule's own description. NEVER the command, the path or the file content.

## Does NOT

- Does NOT prevent the call: it detects it after the agent emitted it, so a `stop` kills the run but the call may already have executed. Real pre-execution blocking exists only where the agent CLI offers it (`--disallowedTools`, ACP permissions), and is not part of this feature.
- Does NOT sandbox anything and a determined agent can evade a pattern (indirection through a script, an encoded command, a renamed binary).
- Does NOT recognise the tool names of agents other than Claude, pi and opencode with certainty: it guesses from a generic table.
- Does NOT judge MCP tools, and does NOT read file contents: only the command or the path of the call.
- Does NOT let a file the agent can write loosen a rule: project files only add or tighten. It cannot, however, stop the agent from editing `~/.devia-app/config.json` or a rule file for the next run (out of scope for a detector).
- Does NOT retry a run a guard stopped.

## Entry points

- `src/shared/domain/guards.ts:evaluateGuards`, `mergeRules`, `normalizeGuardSettings`, `isSafePattern`
- `src/shared/domain/guard-file.ts:parseGuardFile`
- `src/main/features/guards/infrastructure/fs-guard-rules.ts:loadProjectGuards`
- `src/main/features/guards/index.ts:buildGuardsFeature`, `application/guard.service.ts:GuardService`
- `src/main/shared/ports/tool-guard.port.ts:ToolGuard`
- `src/main/features/claude-runner/application/run-instruction.use-case.ts` (the `toolGuard` hook at the `tool_use` point)

## IPC / MCP surface

Renderer event `guard:triggered` (`GuardTriggeredEvent`: ids and the rule's description only) and gateway event `guard` for the Telegram relay. No IPC channel and no MCP tool.

## Persistence

`guards` in `~/.devia-app/config.json` (normalised on load; a partial set merges per rule). Project rules live in the project's `.devia/guards/`. The thread messages are ordinary persisted system messages.

## Config

`DeviaConfig.guards { enabled, rules: { <id>: { enabled, action } } }`, normalised by `normalizeGuardSettings` (unknown ids dropped, missing rules filled with their defaults). Defaults: enabled, the four built-ins on and `warn`, `edit-without-read` off.

## Gotchas

- Everything an agent writes is hostile input to the patterns: they are length-capped, vetted by `isSafePattern` and the judged text is truncated to 4096 characters.
- Project rule files are read with no symlinks (`.devia`, the folder or a file), at most 20 files of 8 KiB; an invalid file is reported by name and reason only, never by content. They are loaded once per run, so a file written during a run applies to the next one.
- Known minor limits (security review): the rule loader can be raced by swapping a file for a FIFO between `lstat` and read; an invalid project rule file is not reported to the user yet; `rm -rf` with split flags (`rm -r -f /`) and `git -C x push -f` are not matched; a non-string `command` is ignored.
- A guard failure (a throwing loader, audit log or listener) never breaks a run: the built-ins still apply and the call goes on.
- After a stop, the cancel message says the call had already been emitted and may have run.

## Tests

`src/shared/domain/guards.test.ts`, `guard-file.test.ts`, `src/main/features/guards/infrastructure/fs-guard-rules.test.ts`, `application/guard.service.test.ts`, `index.test.ts`, `fs-config-repository.guards.test.ts`, the guards cases of `run-instruction.use-case.test.ts`, `guard-line.test.ts` and the router cases, `app-state.guard.spec.ts`, the `patchGuards` cases of the execution section utils spec.

## Unverified

- A real Claude, pi or opencode run hitting a rule (only fake runners and recorded names were used).
- The tool names of Codex, Gemini and the other agents (heuristic).
- Telegram on a phone, and the Settings block and the thread message in the live app.

## Related

- [security.md](security.md), [settings.md](settings.md), [run-modes.md](run-modes.md), [telegram-controller.md](telegram-controller.md), [checkpoint.md](checkpoint.md), [../architecture/security-guards.md](../architecture/security-guards.md)
