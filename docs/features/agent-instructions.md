# Agent instructions size

Status: implemented
Verified: 806bc9d

## Purpose

S-116: an oversized `AGENTS.md` fills the agent's context from the first turn. Devia detects it without spending tokens.

## Does

- Rail: a `!` badge on the Graph icon. `/graph`: a banner with the file, its size, the token cost notice and **Optimize**.
- Optimize asks for confirmation, starts a new session, goes to the chat and sends a prompt in apply mode that splits the content into `docs/` and leaves an index in `AGENTS.md`. It does not commit. Disabled while the agent runs.
- Re-reads on project switch, run end, window focus and when the graph view appears or the graph is reset.
- Measures the root `AGENTS.md` and `CLAUDE.md` of a project that has a code graph, and reports the larger one over 40,000 characters (about 10,000 tokens). A tie reports `AGENTS.md`.

## Does NOT

- Measure projects without a code graph (the agent access switch of the graph does not matter).
- Follow imports from `CLAUDE.md`, or measure global memories.
- Offer a configurable threshold or a way to hide the warning.
- Send file contents to the renderer: only the name and sizes.
- Optimize on its own, or ask for approval of the split before writing: the user reviews the diff.

## Entry points

`src/main/features/agent-instructions/index.ts:buildAgentInstructionsFeature` — wiring
`src/main/features/agent-instructions/application/measure-instructions.ts:measureInstructions` — the rule
`src/shared/domain/agent-instructions.ts` — threshold and types
`src/shared/domain/agent-instructions-prompt.ts:buildOptimizeInstructionsPrompt` — the split run
`src/renderer/app/core/services/agent-instructions-health.service.ts` — shared warning
`src/renderer/app/features/code-graph/components/memory-warning/memory-warning.component.ts` — banner and action

## IPC / MCP surface

`agent-instructions:health`. No MCP tools.

## Persistence

None.

## Config

None.

## Gotchas

- A file that links outside its project is ignored.
- Over 5 MB the file is not read: its byte size is reported as characters.
- Code graph presence is injected (`CodeGraphFeatureBuilt.hasGraph`) so the features stay isolated.

## Tests

`src/main/features/agent-instructions/**/*.test.ts`, `src/shared/domain/agent-instructions-prompt.test.ts`, `agent-instructions-health.service.spec.ts`, `memory-warning.component.spec.ts`.

## Related

[code-graph](code-graph.md).
