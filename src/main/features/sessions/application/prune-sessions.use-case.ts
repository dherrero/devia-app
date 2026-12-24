import type { SessionRetentionStore } from '../../../shared/ports';

const DAY_MS = 86_400_000;

/**
 * S-104: deletes the sessions nobody has used for longer than the retention
 * limit. Only session files go: git worktrees and branches are never touched
 * (unlike a delete the user asks for, this one must not lose commits).
 */
export class PruneSessionsUseCase {
  constructor(private readonly deps: {
    store: SessionRetentionStore;
    /** `null` = cleanup off, or the setting cannot be trusted. */
    days: () => number | null;
    /** `null` = the active sessions are unknown. */
    protectedIds: () => ReadonlySet<string> | null;
    /** Asked right before each delete: the app is usable while this runs. */
    isInUse: (sessionId: string) => boolean;
    now?: () => number;
    pause?: () => Promise<void>;
  }) {}

  /** `mounted`: sessions saved in split-pane layouts, which only the renderer knows. */
  async execute(mounted: ReadonlySet<string> = new Set()): Promise<{ deleted: number }> {
    const days = this.deps.days();
    const protectedIds = this.deps.protectedIds();
    if (days === null || protectedIds === null) return { deleted: 0 };

    const cutoff = (this.deps.now ?? Date.now)() - days * DAY_MS;
    const pause = this.deps.pause ?? (() => new Promise<void>((resolve) => setImmediate(resolve)));
    let deleted = 0;
    for (const ref of this.deps.store.listStored()) {
      // Yield between files so the main process keeps serving the window.
      await pause();
      try {
        const info = this.deps.store.inspectStored(ref);
        if (!info || info.lastUsedAt >= cutoff) continue;
        if (protectedIds.has(ref.sessionId) || mounted.has(ref.sessionId) || this.deps.isInUse(ref.sessionId)) continue;
        if (this.deps.store.deleteStored(ref)) deleted++;
      } catch (err: unknown) {
        console.warn(`[sessions] cleanup skipped ${ref.sessionId}:`, err);
      }
    }
    return { deleted };
  }
}
