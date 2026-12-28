# Shared domain (src/shared/domain/)

Status: implemented
Verified: UNVERIFIED: moved verbatim from AGENTS.md at cc991e9, not re-checked against the code

Plain TypeScript interfaces, no logic, no side effects. Key types:

| Type                                                                             | File                        |
| -------------------------------------------------------------------------------- | --------------------------- |
| `ChatMessage`, `ContentBlock`, `ToolCallRecord`, `MessageUsage`                  | `chat.ts`                   |
| `AgentEvent` (text_delta, tool_use, usage, thinking, …)                          | `agent-event.ts`            |
| `DeviaConfig` (workspaceRoot, agentId, memory, remoteControl, …)                 | `config.ts`                 |
| `RunId`, `DetectedAgentView`, `isForeignEvent()`                                 | `agent.ts`                  |
| `PersistedSession`, `parsePersistedSession()`, `extractSessionIdentity()`        | `session.ts`                |
| `buildHandoffBrief()`, `HandoffBrief` (S-2 cross-agent handoff)                  | `handoff.ts`                |
| `toRelativePath()`                                                               | `path-display.ts`           |
| `IdeId`, `IdeInfo`, `IDE_CATALOG`, `buildIdeSpawn()`, `availableIdes()`           | `ide.ts`                    |
| `ReviewComment`, `buildReviewPrompt()`, `diffSignature()`, `reconcileComments()` | `review-comment.ts`         |
| `GraphNode`, `GraphEdge`, `CodeGraphStatus`, `IndexProgress`, `GraphViewPage`, `NODE_KINDS`, `EDGE_KINDS` (S-44) | `code-graph.ts`             |
| IPC channel names                                                                | `contracts/ipc-channels.ts` |
| Bridge interface                                                                 | `contracts/devia-bridge.ts` |
