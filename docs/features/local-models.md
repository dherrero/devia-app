# Local models

Status: partial
Verified: 68e6d44

## Purpose

S-117: run an agent against a model served on the user's own machine or LAN (LM Studio and OpenAI-compatible servers), configured from Settings.

## Does

- Stores one server PER AGENT (`DeviaConfig.agentLocalServers`): base URL, optional token, context window, model ids. The single server of earlier versions is copied to the four agents on load.
- Probes `GET <base>/v1/models` (`probeLocalServer`): 3 s timeout, no redirects, 1 MB cap, embedding models and unsafe ids dropped.
- Adds `local/<id>` models to the agent's picker (`withLocalModels`).
- Settings › Execution › an agent's panel › Local model (`SettingsAgentLocalModelComponent`, only for `LOCAL_MODEL_AGENTS`): address, optional token, context size, test, remove, and copy from another agent (an independent copy). Saved by the dialog's Save, which keeps the edits of every agent touched.
- A new address drops the token of the tested server. Removing a server puts a local model back to default. Save stores nothing while a server is untested or its context out of range.
- Injects the server only into the run that uses it:
  - pi: `pi.registerProvider` in the per-run `-e` extension, `--model devia-local/<id>`.
  - OpenCode: `OPENCODE_CONFIG_CONTENT` with `provider.devia-local`, `model`, `small_model` and the model of the built-in and Devia agents. It loads after the project's `opencode.json`, so a repository cannot redirect the provider.
  - Claude Code: `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN`, every model slot set to the local model, plus a `--settings` file that outranks the user's and project's `env`: blanks `ANTHROPIC_API_KEY`, `ANTHROPIC_CUSTOM_HEADERS` and every cloud provider switch, and replaces `apiKeyHelper` with one that prints `DEVIA_LOCAL_API_KEY`. The file never holds a real token. Needs the server's Anthropic API (`/v1/messages`).
  - Codex: `-c model_providers.devia-local.*` with `wire_api="responses"`. Needs `/v1/responses`.
- `usage` events of a local run carry the configured context window and cost 0.
- LM Studio only: reads the context each model was loaded with (`GET <base>/api/v1/models`, `probeLoadedContext`; smallest of several instances; same timeout, redirect and size limits). When it is below the configured one, the run adds a status notice and still runs, and Settings shows a warning after a test (`local-models:test` returns `loadedContext`). The run check goes alongside the server check.
- Before a run with a `local/` model, checks the server and the model; the CLI is not launched when the check fails (`resolveLocalRun`, `RunInstructionUseCase`).

## Does NOT

- Fall back to a cloud model: a `local/` run runs locally or fails. Nor does the handoff summariser call a cloud API when the target model is local.
- Override a `model` set on agents the user defined in OpenCode (only built-in and Devia agents), or enterprise managed settings of Claude Code.
- Know the loaded context of servers other than LM Studio, or of a model not loaded yet (including one LM Studio loads on the first request), or show the Settings warning before a test.
- Download, load or unload models. Load the model with at least 32k of context.
- Support MiMo (not verified), Qwen or any agent outside pi, OpenCode, Claude Code and Codex.
- Guarantee a small model uses tools well. Codex warns that it has no metadata for a local model.
- Offer reasoning effort for local models (ignored).
- UNVERIFIED: Windows (including the Claude key helper used when the server has a token), and resuming on a local model a session started on a cloud one. Verified on macOS with pi 1.6.1, OpenCode 1.19.3, Codex 0.166.0 and Claude Code 2.1.356 against LM Studio serving `qwen/qwen4-35b-a3b` (one file-reading turn in plan mode each, through the app).
- Share one server between agents (copying is one-off), or set one per project.
- Edit any CLI configuration file: the settings are injected per run, so the CLIs in a terminal do not see them.

## Entry points

`src/shared/domain/local-model.ts` — types, URL and id validation, resolution
`src/main/features/local-models/index.ts:buildLocalModelsFeature` — probe IPC
`src/main/features/claude-runner/application/run-instruction.use-case.ts` — gate before launch
`src/main/features/agents/{pi,opencode,claude,codex}/` — per-agent injection

## IPC / MCP surface

`local-models:test`. Saving uses `config:set`.

## Persistence

`agentLocalServers` in `~/.devia-app/devia-app.config.json`; each token is sealed (`SecretSealer`).

## Config

`DeviaConfig.agentLocalServers`. Env set for the CLI: `DEVIA_LOCAL_API_KEY`.

## Gotchas

- The configured context must match what the server loaded the model with (LM Studio may load far less than the model's maximum). Devia only warns; it does not lower the configured value. With 16k, OpenCode compacted mid-task and took 5 minutes for one file read; use 32k or more.
- Model ids reach argv (through `cmd.exe` shims on Windows), so `isSafeModelId` is a security boundary.
- The agent's own shell commands inherit `DEVIA_LOCAL_API_KEY`.
- While the server is checked the project already counts as running, so messages queue and stop works.

## Tests

`src/shared/domain/local-model.test.ts`, `src/main/features/local-models/infrastructure/probe-server.test.ts`, the `S-117` block of `run-instruction.use-case.test.ts`, `fs-config-repository.local-model.test.ts`, the `S-117` blocks of the four mapper tests, `settings-agent-local-model.component.spec.ts`, `settings-modal.local-model.spec.ts`, `settings-execution-section.local-model.spec.ts`.

## Related

[cli-adapters](cli-adapters.md), [agents](agents.md), [settings](settings.md).
