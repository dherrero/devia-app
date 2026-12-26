# MCP server manager

Status: implemented
Verified: b08bff62130756f1e2eb66ac2578efbef65c2823

## Purpose

Registry, installer, prober and writer of MCP servers: what the user configures in the manager reaches every agent.

## Does

- `McpServerRegistry` loads `mcp-servers.json` at `register()` and `McpConfigWatcher` refreshes it on external edits (#274). Source of truth: `~/.devia-app/mcp-servers.json` (global) or `<project>/.devia/mcp-servers.json` (project scope); writes are atomic (`writeRegistry`).
- Project-scope servers are kept per project (`infrastructure/project-servers.ts:ProjectMcpServers`), never in the global registry: `mcp:list` takes the project shown, a run gets the global servers plus its project's (same id: the project's wins), and agent files of one project never receive another's. `<project>/.devia/mcp-servers.json` comes with the repository, so an entry runs, is probed or is copied to an agent file only when its command, args and env match what the user installed (`~/.devia-app/mcp-trusted.json`); others are listed as not enabled and left in place. Saving one from the form installs it; switching direct/code mode does not, and is refused until then. The installed tab tells apart a global and a project server with the same id. Project syncs never prune: what must leave is named.
- `McpServerConfig` (`src/shared/domain/mcp.ts`): `id`, `command`, `args`, `env` (filtered by `allowedEnvKeys`), `enabled`, `agents` (default `['claude']`), `scope` (`global` | `project`), `source` (`npm` | `uvx` | `binary` | `manual`), `pinned`, `startupTimeoutSec` (Codex), `defaultToolsApprovalMode` (Codex), `exposure` (`direct` | `deferred` | `codemode` | `hidden`).
- Per-agent native config targets (`src/main/features/mcp/domain/agent-targets.ts`): claude (`~/.claude.json`, `.mcp.json`; json-merge), codex (`~/.codex/config.toml`, `.codex/config.toml`; toml-merge), gemini (`~/.gemini/settings.json`), opencode (`~/.config/opencode/opencode.json`, `opencode.json`), cursor-agent (`~/.cursor/mcp.json`), copilot (`~/.copilot/mcp-config.json`), qwen (`~/.qwen/settings.json`), grok (`~/.grok/user-settings.json`, `grok-array` strategy: nested `mcp.servers[]`), pi (`~/.pi/agent/mcp.json`, `.pi/mcp.json`). `McpAgentId` has exactly these nine.
- `McpSyncWriter` + `marker-merge.ts` write entries with a `__devia_managed` marker so Devia only touches its own; `BUNDLED_SERVER_IDS` = `devia-memory`, `devia-kanban`, `devia-code-graph`, `devia-ui` are never pruned by the catalog sync unless listed in `removedIds`; Gemini's target sets `jsonOmitMarker` (it rejects the marker key).
- Catalog: a built-in catalog (`MCP_CATALOG`, `src/renderer/app/features/mcp/catalog.ts`) offers eight one-click servers: Context7, Sequential Thinking, Filesystem MCP, GitHub MCP, Playwright MCP, Memory MCP, Fetch MCP, Git MCP.
- Use cases: install/upsert (`InstallMcpUseCase`, takes a snapshot first), remove, probe (`mcp:probe`), set exposure (`SetMcpExposureUseCase`, `mcp:set-exposure`: Direct vs Via code mode, see [code-mode.md](code-mode.md)).
- Editing: Installed → Edit opens the custom form filled from `mcp:get` (`McpServerRegistry.editView`, the ONE call that returns env VALUES, only when the user opens the form); saving goes through the same `mcp:install` upsert, keeping `exposure`/`createdAt`/`pinned`, and removes the server from any agent that was unticked. Id and scope are locked while editing; args accept double quotes (`splitArgs`/`joinArgs`).
- Claude: the temp `--mcp-config` file builder (`infrastructure/temp-config-writer.ts`) and per-project grants (`grantClaudeMcpAccess` in `src/main/shared/claude-defaults.ts`, writes `permissions.allow += mcp__<id>` and, for project-scope `.mcp.json` servers, `enabledMcpjsonServers`). Enterprise managed config (`managed-mcp.json`) disables injection ([claude-runner.md](claude-runner.md)).
- Removing a server rewrites the agent files with the same rule as installing: servers exposed via code mode are never written back. "Probe" starts the server with the app environment, the toolchain PATH and the server's own env, and takes the first stdout line that answers `initialize` (banners are skipped).

## Does NOT

- Install audit (S-72, [install-audit.md](install-audit.md)): `mcp:install` audits the candidate before any write and refuses serious findings that were not acknowledged; `mcp:audit` shows them first. Servers written by hand into the config files do not pass through it.
- Does NOT write config for agents with no target: deepseek, qoder, kimi, hermes (ACP agents get servers through `session/new.mcpServers`), so an agent that cannot load MCP while the user configured servers gets a status notice.
- Does NOT forward MCP `http`/`sse` servers to ACP agents (stdio only).
- Does NOT hot-load into a running agent: a change applies from the next run.
- Does NOT block engram for non-Claude agents (only Claude has `--strict-mcp-config`); the Settings UI warns.
- Does NOT auto-allow hand-edited `.mcp.json` entries (it adds specific ids, never `enableAllProjectMcpServers`).

## Entry points

- `src/main/features/mcp/index.ts:buildMcpFeature` — wiring
- `src/main/features/mcp/domain/registry.ts:McpServerRegistry`
- `src/main/features/mcp/domain/agent-targets.ts:resolveAgentTarget`
- `src/main/features/mcp/infrastructure/mcp-sync-writer.ts:McpSyncWriter`
- `src/main/features/mcp/infrastructure/marker-merge.ts:BUNDLED_SERVER_IDS`
- `src/main/features/mcp/application/install-mcp.use-case.ts:InstallMcpUseCase`
- `src/main/features/mcp/application/set-mcp-exposure.use-case.ts:SetMcpExposureUseCase`
- `src/main/features/mcp/ipc/mcp.ipc.ts`
- `src/renderer/app/features/mcp/mcp-modal.component.ts` — manager UI

## IPC / MCP surface

- `mcp:get`, `mcp:install`, `mcp:remove`, `mcp:probe`, `mcp:sync`, `mcp:set-exposure`, `mcp:list-changed`.

## Persistence

`~/.devia-app/mcp-servers.json`, `<project>/.devia/mcp-servers.json`, `~/.devia-app/tmp/mcp-<uuid>.json` (ephemeral, swept at startup, 24 h TTL), agent-native config files above.

## Config

`config.memory.blockExternalMemory` (Claude `--strict-mcp-config`), `DEVIA_ASSUME_ENTERPRISE_MCP=1|0` override.

## Gotchas

- A target config that does not parse (comments, trailing commas) is left untouched and the sync reports it; a legacy run then falls back to its plain-text protocol. A broken `mcp-servers.json` keeps the last good catalog and blocks install/remove; entries that fail validation stay in the file.
- New server ids are `[A-Za-z0-9_-]` (they become TOML table names; older ids still load and are quoted). A hand-written Codex table with the same id is refused, not duplicated.

- Native-config delivery of Devia's own servers is ONE write per run (`NativeConfigMcpDelivery`, `prune: false`); the manager sync (`prune: true`) never prunes bundled ids. This fixed the bug where each injector deleted the server the previous one wrote.
- Codex's default 10 s MCP startup timeout drops Devia's Electron-spawned servers silently, so bundled servers set `startupTimeoutSec`.
- Grok's config is GLOBAL (`~/.grok/user-settings.json`); sandbox `HOME` in any script or test that delivers to grok.
- The old S-24 `devia-ask` entry is retired on every delivery (only entries with the `__devia_managed` marker).

## Tests

`src/main/features/mcp/mcp.test.ts`, `src/main/features/mcp/domain/agent-targets.test.ts`, `src/main/features/mcp/infrastructure/*.test.ts`.

## Related

[../mcp/01-cli-paths-audit.md](../mcp/01-cli-paths-audit.md), [../mcp/02-scope-decision.md](../mcp/02-scope-decision.md), [agents.md](agents.md), [code-mode.md](code-mode.md), [snapshot.md](snapshot.md), [../reference/mcp-servers.md](../reference/mcp-servers.md)
