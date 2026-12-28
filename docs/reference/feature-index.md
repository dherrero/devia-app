# Features (src/main/features/)

Status: implemented
Verified: UNVERIFIED: moved verbatim from AGENTS.md at cc991e9, not re-checked against the code

One row per feature: a one-line summary and the page that holds the detail. **`docs/` is the source of truth for what each feature does and does NOT do** (see "Documentation is part of the change" below). The full capability matrix is [docs/capabilities.md](../capabilities.md); the index is [docs/README.md](../README.md).

| Feature | Purpose | Docs |
| --- | --- | --- |
| `claude-runner` | Agent-agnostic core of a run: builds the `AgentRunPlan`, composes the system prompt, lifecycle, `RunInteraction` (cards + answers), auto-resume | [claude-runner](../features/claude-runner.md) |
| `agents` | S-30: one mapper per agent behind the `AgentMapper` port (`claude/`, `codex/`, `pi/`, `opencode/`, generic `acp/`, `LegacyMapper`) with typed wire contracts and golden fixtures | [agents](../features/agents.md) |
| `cli-adapters` | Agent defs (binary, models, flags, auth probes), detection, spawn-only launcher, legacy stream parsers, error classification, raw CLI log capture | [cli-adapters](../features/cli-adapters.md) |
| `workspace` | Config persistence, project listing, tech detection, new-from-base, trash/move | [workspace](../features/workspace.md) |
| `sessions` | Per-project chat history on disk (`~/.devia-app/sessions/`), switch/adopt/delete, stats rollups, startup cleanup of old sessions | [sessions](../features/sessions.md) |
| `session-import` | Import existing Claude, Codex and Grok sessions with native resume | [session-import](../features/session-import.md) |
| `queue` | Per-session instruction queue (add, reorder, pause) | [queue](../features/queue.md) |
| `terminal` | node-pty terminal per project | [terminal](../features/terminal.md) |
| `git` | Status watcher, diff, branch switcher, ff-only pull, session worktrees | [git](../features/git.md) |
| `mcp` | MCP server registry, per-agent native-config sync, exposure (direct / code mode), catalog | [mcp](../features/mcp.md) |
| `project-tree` | File tree with git status overlay (click opens the editor) | [project-tree](../features/project-tree.md) |
| `file-editor` | S-78: edit one UTF-8 project file from the tree (CodeMirror 6): containment, symlink, binary, 1 MiB and mtime-conflict guards; renderer tabs/editor view in `renderer/app/features/file-editor/` | [file-editor](../features/file-editor.md) |
| `skills` | Skill discovery (GitHub/local), install into each agent's dir, list, remove | [skills](../features/skills.md) |
| `skill-registry` | Per-project `.devia/skill-registry.md` index | [skill-registry](../features/skill-registry.md) |
| `sub-agents` | Reusable sub-agent definitions synced to each CLI | [sub-agents](../features/sub-agents.md) |
| `prompt-packs` | Prompt packs scanned from disk (no UI yet) | [prompt-packs](../features/prompt-packs.md) |
| `starter-kits` | S-39: the Devia Method kit delivered to every agent | [starter-kits](../features/starter-kits.md) |
| `cross-agent` | S-56: the Devia Method controller hands an implementer/reviewer job to another detected agent (`devia_assign_agents` in plan, `devia_spawn_agent` in apply): role→agent map per project, worker registry and limits, own worktree from the controller HEAD, `ff-only` integration, worker bubbles in the chat, Telegram flow. Off by default (`crossAgent.enabled`) | [cross-agent](../features/cross-agent.md) |
| `status` | Process/state snapshot for the status modal | [status](../features/status.md) |
| `docker-compose` | deploy / down / logs per project | [docker-compose](../features/docker-compose.md) |
| `outbox` | Files emitted by the agent, archived and optionally relayed to the chat | [outbox](../features/outbox.md) |
| `attachments` | Composer attachments of any type, caps enforced in both processes | [attachments](../features/attachments.md) |
| `voice` | Local Whisper dictation | [voice](../features/voice.md) |
| `clone` | `git clone` into the workspace | [clone](../features/clone.md) |
| `pinned-projects` | Sidebar pinning | [pinned-projects](../features/pinned-projects.md) |
| `shell` | openPath/reveal policy, open in IDE, upgrade link | [shell](../features/shell.md) |
| `security` | Audit log plus a guard library (several primitives not wired in) | [security](../features/security.md) |
| `memory` | Devia persistent memory, `devia-memory` MCP server, engram import | [memory](../features/memory.md) |
| `ui-tools` | S-25: all interface tools as one `devia-ui` MCP server | [ui-tools](../features/ui-tools.md) |
| `sdd` | Kanban board and the `devia-kanban` MCP server | [sdd](../features/sdd.md) |
| `snapshot` | Config snapshots before destructive MCP/skills/sub-agent writes | [snapshot](../features/snapshot.md) |
| `context-compression` | Auxiliary-LLM compression and handoff summaries (not used by runs) | [context-compression](../features/context-compression.md) |
| `context-recovery` | Re-inject memory after the agent compacted itself | [context-recovery](../features/context-recovery.md) |
| `auto-update` | electron-updater wiring | [auto-update](../features/auto-update.md) |
| `code-graph` | S-44: own code graph, `devia-code-graph` server, `/graph` view | [code-graph](../features/code-graph.md) |
| `agent-instructions` | S-116: warns when a project's `AGENTS.md`/`CLAUDE.md` passes 40,000 chars (projects with a graph) | [agent-instructions](../features/agent-instructions.md) |
| `routines` | S-86: scheduled / recurring AI runs (prompt or kanban-spec cycle), `/routines` view | [routines](../features/routines.md) |
| `local-models` | S-117/S-118: a local model server (LM Studio) per agent for pi, OpenCode, Claude Code and Codex, injected per run; never falls back to the cloud | [local-models](../features/local-models.md) |
| `keep-awake` | S-103: footer switch that holds back idle suspension (Electron blocker plus a Windows/Linux helper); the only owner of a sleep blocker | [keep-awake](../features/keep-awake.md) |
| `code-mode` | S-50: sandboxed scripts over the user's MCP servers | [code-mode](../features/code-mode.md) |
| `claude-login` | S-80: renew an expired Claude Code subscription login from the app or Telegram (`claude auth login`: URL out, pasted code back, one at a time) | [claude-login](../features/claude-login.md) |
| `telegram-controller` | Telegram remote control, UI-tool policy for remote runs, `ask_user`/`confirm`/`assign_agents` cards as inline buttons (S-76), file relay | [telegram-controller](../features/telegram-controller.md) |

Cross-cutting capabilities: [run-modes](../features/run-modes.md), [auto-continue](../features/auto-continue.md), [session-stats](../features/session-stats.md), [session-handoff](../features/session-handoff.md), [split-view](../features/split-view.md), [chat-ui](../features/chat-ui.md), [settings](../features/settings.md).
