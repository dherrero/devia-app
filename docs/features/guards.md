# Guards

Status: in progress (settings and rule engine done; the run hook and the surfaces follow in S-71)
Verified: not yet

## Purpose

Detect risky tool calls an agent emits (a destructive shell command, a force-push, a hard reset, a write to a secret file) and warn the user or stop the run (S-71). Devia sees every tool call of every agent at one point, so the check is agent-agnostic. It is a detector, not a sandbox: it runs after the agent emitted the call.

## Does

- Normalises a tool call of any agent to a kind (`shell`, `file_write`, `file_read`, `other`) in `src/shared/domain/guards.ts:normalizeToolCall`; unknown tools are `other` and never match.
- Built-in rules (`BUILTIN_GUARDS`: `destructive-shell`, `force-push`, `hard-reset`, `secret-file-write`) plus the opt-in `edit-without-read`, each with its own on/off and `warn`|`stop` action (`DeviaConfig.guards`, block in Settings › Execution).
- Project rules: `<project>/.devia/guards/*.md` (`guard-file.ts:parseGuardFile`, `fs-guard-rules.ts:loadProjectGuards`); they can only add rules or raise a built-in to `stop`, never weaken one.

## Does NOT

- Does NOT prevent the call: it detects it after the agent emitted it.
- Does NOT sandbox anything, and a determined agent can evade a pattern.

## Entry points

- `src/shared/domain/guards.ts:evaluateGuards`, `mergeRules`, `normalizeGuardSettings`
- `src/shared/domain/guard-file.ts:parseGuardFile`
- `src/main/features/guards/infrastructure/fs-guard-rules.ts:loadProjectGuards`

## IPC / MCP surface

None yet: the run hook, its events and the gateway line come with the rest of S-71.

## Persistence

`guards` in `~/.devia/config.json` (normalised on load; a partial set merges per rule). Project rules live in the project's `.devia/guards/`.

## Config

`DeviaConfig.guards { enabled, rules: { <id>: { enabled, action } } }`, normalised by `normalizeGuardSettings` (unknown ids dropped, missing rules filled with their defaults).

## Gotchas

- Everything an agent writes is hostile input to the patterns: they are length-capped, vetted by `isSafePattern` (no back-references, no repeated group with a quantifier or alternation) and the judged text is truncated.
- Project rule files are read with no symlinks, at most 20 files of 8 KiB; an invalid file is reported by name and reason only, never by content.

## Tests

`src/shared/domain/guards.test.ts`, `guard-file.test.ts`, `src/main/features/guards/infrastructure/fs-guard-rules.test.ts`, `fs-config-repository.guards.test.ts`, the `patchGuards` cases of the execution section utils spec.

## Unverified

- Everything with a real agent; the run hook is not wired yet.

## Related

- [security.md](security.md), [settings.md](settings.md), [checkpoint.md](checkpoint.md)
