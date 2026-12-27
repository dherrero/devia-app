# Agent instructions size

Status: implemented
Verified: 806bc9d

## Purpose

S-116: an oversized `AGENTS.md` fills the agent's context from the first turn. Devia detects it without spending tokens.

## Does

- Measures the root `AGENTS.md` and `CLAUDE.md` of a project that has a code graph, and reports the larger one over 40,000 characters (about 10,000 tokens). A tie reports `AGENTS.md`.

## Does NOT

- Measure projects without a code graph (the agent access switch of the graph does not matter).
- Follow imports from `CLAUDE.md`, or measure global memories.
- Offer a configurable threshold or a way to hide the warning.
- Send file contents to the renderer: only the name and sizes.

## Entry points

`src/main/features/agent-instructions/index.ts:buildAgentInstructionsFeature` — wiring
`src/main/features/agent-instructions/application/measure-instructions.ts:measureInstructions` — the rule
`src/shared/domain/agent-instructions.ts` — threshold and types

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

`src/main/features/agent-instructions/**/*.test.ts`.

## Related

[code-graph](code-graph.md).
