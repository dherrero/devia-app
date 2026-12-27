# Local models

Status: partial
Verified: 806bc9d

## Purpose

S-117: run an agent against a model served on the user's own machine or LAN (LM Studio and OpenAI-compatible servers), configured from Settings.

## Does

- Stores ONE server (`DeviaConfig.localModelServer`): base URL, optional token, context window, model ids.
- Probes `GET <base>/v1/models` (`probeLocalServer`): 3 s timeout, no redirects, 1 MB cap, embedding models and unsafe ids dropped.
- Adds `local/<id>` models to the pickers of the agents in `LOCAL_MODEL_AGENTS` (`withLocalModels`).
- Before a run with a `local/` model, checks the server and the model; the CLI is not launched when the check fails (`resolveLocalRun`, `RunInstructionUseCase`).

## Does NOT

- Fall back to a cloud model: a `local/` run runs locally or fails.
- Download, load or unload models.
- Support more than one server.
- Edit any CLI configuration file: the settings are injected per run, so the CLIs in a terminal do not see them.

## Entry points

`src/shared/domain/local-model.ts` — types, URL and id validation, resolution
`src/main/features/local-models/index.ts:buildLocalModelsFeature` — probe IPC
`src/main/features/claude-runner/application/run-instruction.use-case.ts` — gate before launch

## IPC / MCP surface

`local-models:test`. Saving uses `config:set`.

## Persistence

`localModelServer` in `~/.devia-app/devia-app.config.json`; the token is sealed (`SecretSealer`).

## Config

`DeviaConfig.localModelServer`. Env set for the CLI: `DEVIA_LOCAL_API_KEY`.

## Gotchas

- Model ids reach argv (through `cmd.exe` shims on Windows), so `isSafeModelId` is a security boundary.
- While the server is checked the project already counts as running, so messages queue and stop works.

## Tests

`src/shared/domain/local-model.test.ts`, `src/main/features/local-models/infrastructure/probe-server.test.ts`, the `S-117` block of `run-instruction.use-case.test.ts`, `fs-config-repository.local-model.test.ts`.

## Related

[cli-adapters](cli-adapters.md), [agents](agents.md), [settings](settings.md).
