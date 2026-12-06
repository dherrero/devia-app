/**
 * Which tab the chat panel is rendering.
 *
 * - `chat`    — message feed + composer + queue panel.
 * - `changes` — `ds-diff-viewer` over the project's working tree.
 * - `editor`  — `ds-editor-view`: the files opened from the tree (S-78).
 *
 * Persisted only in-memory: switching projects always resets to `chat`.
 */
export type ChatView = 'chat' | 'changes' | 'editor';
