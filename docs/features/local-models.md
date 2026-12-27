# Local models

Status: partial
Verified: ff99f53

## Purpose

S-117: run an agent against a model served on the user's own machine or LAN (LM Studio and OpenAI-compatible servers), configured from Settings.

## Does

- Stores ONE server (`DeviaConfig.localModelServer`): base URL, optional token, context window, model ids.
- Probes `GET <base>/v1/models` (`probeLocalServer`): 3 s timeout, no redirects, 1 MB cap, embedding models and unsafe ids dropped.
- Adds `local/<id>` models to the pickers of the agents in `LOCAL_MODEL_AGENTS` (`withLocalModels`).
- Settings › Execution › Local model server (`SettingsLocalModelsSectionComponent`): address, optional token, context size, test, save, remove.
- Injects the server only into the run that uses it:
  - pi: `pi.registerProvider` in the per-run `-e` extension, `--model devia-local/<id>`.
  - OpenCode: `provider.devia-local` in the per-run `OPENCODE_CONFIG`.
  - Claude Code: `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN`, every model slot set to the local model, `ANTHROPIC_API_KEY` blanked, plus a `--settings` file (no token) so a user `env` block cannot redirect the run. Needs the server's Anthropic API (`/v1/messages`).
  - Codex: `-c model_providers.devia-local.*` with `wire_api="responses"`. Needs `/v1/responses`.
- `usage` events of a local run carry the configured context window and cost 0.
- Before a run with a `local/` model, checks the server and the model; the CLI is not launched when the check fails (`resolveLocalRun`, `RunInstructionUseCase`).

## Does NOT

- Fall back to a cloud model: a `local/` run runs locally or fails.
- Download, load or unload models. Load the model with at least 32k of context.
- Support MiMo (not verified), Qwen or any agent outside pi, OpenCode, Claude Code and Codex.
- Guarantee a small model uses tools well. Codex warns that it has no metadata for a local model.
- Offer reasoning effort for local models (ignored).
- UNVERIFIED: Windows, and resuming on a local model a session started on a cloud one. Verified on macOS with pi 1.6.1, OpenCode 1.19.3, Codex 0.166.0 and Claude Code 2.1.356 against LM Studio serving `qwen/qwen4-35b-a3b` (one file-reading turn in plan mode each, through the app).
- Support more than one server.
- Edit any CLI configuration file: the settings are injected per run, so the CLIs in a terminal do not see them.

## Entry points

`src/shared/domain/local-model.ts` — types, URL and id validation, resolution
`src/main/features/local-models/index.ts:buildLocalModelsFeature` — probe IPC
`src/main/features/claude-runner/application/run-instruction.use-case.ts` — gate before launch
`src/main/features/agents/{pi,opencode,claude,codex}/` — per-agent injection

## IPC / MCP surface

`local-models:test`. Saving uses `config:set`.

## Persistence

`localModelServer` in `~/.devia-app/devia-app.config.json`; the token is sealed (`SecretSealer`).

## Config

`DeviaConfig.localModelServer`. Env set for the CLI: `DEVIA_LOCAL_API_KEY`.

## Gotchas

- The configured context must match what the server loaded the model with (LM Studio may load far less than the model's maximum). With 16k, OpenCode compacted mid-task and took 5 minutes for one file read; use 32k or more.
- Model ids reach argv (through `cmd.exe` shims on Windows), so `isSafeModelId` is a security boundary.
- An `opencode.json` in the repository that defines `devia-local` would override the per-run one.
- While the server is checked the project already counts as running, so messages queue and stop works.

## Tests

`src/shared/domain/local-model.test.ts`, `src/main/features/local-models/infrastructure/probe-server.test.ts`, the `S-117` block of `run-instruction.use-case.test.ts`, `fs-config-repository.local-model.test.ts`, the `S-117` blocks of the four mapper tests, `settings-local-models-section.component.spec.ts`.

## Related

[cli-adapters](cli-adapters.md), [agents](agents.md), [settings](settings.md).
