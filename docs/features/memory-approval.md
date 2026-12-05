# Memory approval queue

Status: implemented (queue, approval use case, Settings list and switch; only tested with fakes, never with a real agent run)
Verified: c2b9111096cb4c9672bd1b1ab63c1141bed34e06

## Purpose

What an agent "learns" does not enter the memory every agent recalls until the user approves it (S-73). Today an agent saves with `mem_save` and the entry is recalled in the next turns of ALL agents, so a wrong conclusion or an instruction smuggled in from a web page or a foreign repo would spread. The queue is a filter in front of that, not a sandbox.

## Does

- With `memory.requireApproval` on (default), the `devia-memory` MCP server queues every agent `mem_save`, of any type, as a pending proposal (`src/main/features/memory/mcp-server/memory-tools.ts:queueProposal`) and answers the agent that it is saved as pending and NOT remembered until the user approves it. Nothing is written to the observations store.
- Pending proposals live ONLY in their own file next to each store: `projects/<key>/memory-pending.json` and `memory-pending-global.json` (`src/main/features/memory/infrastructure/pending-store.ts:PendingStore`). Every read goes to disk (another process writes), writes are temp file + rename under a lock directory (stale after 5 s, waits at most 1 s), a corrupt file reads as empty and is set aside as `.corrupt`. No recall path reads these files, so `mem_search`, `mem_context`, `mem_get_observation` and the context injected at the start of a turn never see a pending item.
- Caps per scope (`src/shared/domain/memory-approval.ts:PENDING_CAPS`): 200 pending, title 200 characters, content 8 KiB; an identical title and content is not duplicated; over a cap the agent is told and nothing is saved. The title is flattened to one line (control, bidirectional and invisible characters become spaces).
- Fail closed: the server is told `--require-approval 0|1` by `MemoryMcpInjector.serverConfig` on every call (a throwing reader means `1`), and `parseRequireApprovalFlag` turns the gate off ONLY for an explicit `0`. A missing flag, a missing queue or an old config means gated.
- The user decides in Settings > Memory (`MemoryApprovalUseCase`, IPC `memory:pending-list|pending-approve|pending-reject`): approve, edit and approve (re-validated with the same caps) or reject, one by one or by selection. Approving saves through `MemoryUseCase.save` with the proposal's ORIGINAL agent, type, project, scope and topic key; if a live observation owns the topic key the list says "approving replaces <title>" first.
- Audit log entries `memory-approval:approved` and `memory-approval:rejected` (agent `devia`, counts only, none for zero); never a title or content.
- A 2 s poll of the known pending files (`PendingWatcher`) emits `memory:pending-changed { scope }` when another process wrote one; the renderer re-lists and toasts once per increase (`AppStateService`), never with content.
- Session summaries (S-74): with the gate on, a summary an agent writes through `mem_session_summary` is stored with `unreviewed: true` (`memory-tools.ts`, `MemoryUseCase.sessionSummary`). The automatic prompt recall (`MemoryUseCase.recall`, which passes `includeUnreviewed: false`) and the cross-agent handoff source (`recentSessionSummary`) never include it. The agent can read it back with `mem_context`, where every text carries a fixed `[UNREVIEWED ...]` warning (in `sessions[].summary` and in `recentSummaries`). Settings > Memory marks it, shows its WHOLE text (not a clamped snippet) and offers Approve (clears the flag) or Discard (deletes), one by one or for all unreviewed; a decision binds to the version listed (`endedAt`), so text an agent rewrote after it was shown is refused as stale (`memory:session-review`, `MemoryApprovalUseCase.reviewSummaries`; audit `memory-approval:summary-approved|summary-discarded`, counts only). Only an unreviewed id can be touched. An update of the same session re-marks it. Devia's own summaries (auto, handoff, checkpoint) and every pre-existing one are not flagged.
- Not gated, on purpose: `mem_save_prompt`, Devia's own auto-capture and checkpoints, engram import, and what the user adds by hand.

## Does NOT

- Does NOT stop an agent with file access from editing the memory files directly, or from writing `~/.devia-app/devia-app.config.json` to turn the gate off for the NEXT run: it is a filter, not a sandbox.
- Does NOT apply a change of the setting to a run that already started: the flag is fixed when the server spawns.
- Does NOT extract lessons by itself at the end of a run (no auto-memory).
- Does NOT audit the proposal itself (`proposed`): the MCP server process has no audit log.
- Does NOT notify through Telegram.
- Does NOT show a diff against the entry an approval replaces (only its title and the topic key); an edit that the main process refuses stays open with a message.
- Does NOT queue `mem_session_summary` like `mem_save` (the Devia Method closes every session with it): an agent-written summary is STORED, but marked `unreviewed` (S-74, below) so it stays out of the prompt injection; it is bounded to 16 KiB, and `mem_save_prompt` to 8 KiB (prompts are not read by any recall path). An agent can still overwrite another session's summary by `session_id` (the content is then unreviewed again, but history is lost); limiting the session an agent can write is a possible follow-up.
- Does NOT hand the previous agent's rich summary to the next agent in a cross-agent handoff until it is approved (`recentSessionSummary` excludes unreviewed): the handoff falls back to its other source.
- Does NOT flag the handoff records and checkpoint briefs Devia writes (found in the S-74 review): they enter the prompt recall as ordinary summaries and carry agent-influenced text (the chat tail and the compressed handoff summary; kanban titles and the branch name). Out of scope here, a possible follow-up.
- Does NOT keep the mark across a downgrade or an old `devia-memory` process spawned before the upgrade: those write and save without the flag. The Settings list shows only the newest 10 sessions (`CONTEXT_SESSION_LIMIT`), so older unreviewed ones stay out of the prompt but out of sight until newer ones are decided.
- Does NOT cover what Devia itself writes from agent output at the end of a run (the auto summary, checkpoints, handoffs): they are not agent tool calls.
- Does NOT stop an agent from filling the 200-slot queue with junk (the legitimate ones then hear "queue full") or from causing one toast per increase; the toast only follows the selected project.

## Entry points

- `src/shared/domain/memory-approval.ts:normalizeProposalInput`, `parseRequireApprovalFlag`, `PENDING_CAPS`
- `src/main/features/memory/infrastructure/pending-store.ts:PendingStore`
- `src/main/features/memory/infrastructure/pending-watcher.ts:PendingWatcher`
- `src/main/features/memory/application/memory-approval.use-case.ts:MemoryApprovalUseCase`
- `src/main/features/memory/mcp-server/memory-tools.ts` (`mem_save` case), `server.ts`, `memory-mcp-injector.ts`
- `src/renderer/app/features/settings/settings-modal/components/settings-memory-section/`

## IPC / MCP surface

IPC `memory:pending-list`, `memory:pending-approve`, `memory:pending-reject`; event `memory:pending-changed`. No new MCP tool: `mem_save` keeps its name and shape and changes only its answer.

## Persistence

`memory-pending.json` per project and `memory-pending-global.json`, beside the memory stores (`.lock` directories and `.corrupt` files can appear next to them).

## Config

`memory.requireApproval` (optional boolean, default true; only an explicit `false` turns it off).

## Gotchas

- The pre-S-30 golden comparison (`legacy-mapper.equivalence.test.ts`) strips the new `--require-approval` argument: the second intended difference from that golden.
- The text of a proposal is cleaned when it is queued and again when it is edited: control characters (except line breaks and tabs), bidirectional, zero-width, soft-hyphen and Unicode tag characters are removed, so what the user reads is what is stored.
- An unreadable pending file (any error but "does not exist") is NOT an empty queue: the agent is told it is unavailable and nothing is written over it. A lock directory stamped in the future counts as stale. Two processes that both find a stale lock can still race; the 1 s wait then proceeds unlocked (a lost update is the lesser harm).
- Approving saves first and then removes the proposal; a crash in between leaves a duplicate that the store's duplicate check absorbs on retry.
- Two proposals with the same topic key: approving the second replaces the first one's observation (the usual topic-key upsert).

## Tests

`src/shared/domain/memory-approval.test.ts`, `pending-store.test.ts`, `pending-watcher.test.ts`, `memory-tools.approval.test.ts`, `memory-mcp-injector.test.ts`, `fs-config-repository.memory-approval.test.ts`, `memory-approval.use-case.test.ts` (including the summary review), `memory.use-case.test.ts` (unreviewed summaries), `memory.ipc.pending.test.ts`, `settings-memory-section.pending.spec.ts`, `app-state.memory-pending.spec.ts`.

## Unverified

- A real agent run proposing a lesson and the user approving it in the live app.
- The setting taking effect on the next real run of each agent.
- Windows (lock directories and rename semantics).

## Related

- [memory.md](memory.md), [security.md](security.md), [guards.md](guards.md), [install-audit.md](install-audit.md), [../architecture/security-guards.md](../architecture/security-guards.md)
