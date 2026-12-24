/** A session file found on disk, addressed by its folder name (not by project path). */
export interface StoredSessionRef {
  projectDir: string;
  sessionId: string;
}

/**
 * S-104: the view of the session store that automatic cleanup needs. Kept apart
 * from `SessionStore` because it walks every project at once.
 */
export interface SessionRetentionStore {
  listStored(): StoredSessionRef[];
  /** `null` = missing or unreadable: such a session is never deleted. */
  inspectStored(ref: StoredSessionRef): { lastUsedAt: number } | null;
  /** Archives the session's cost first; `false` = the session is still there. */
  deleteStored(ref: StoredSessionRef): boolean;
}
