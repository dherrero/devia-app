import { Injectable } from '@angular/core';
import type { PendingAttachment } from '../chat-panel/models/pending-attachment.model';

/** Unsent composer state preserved across chat-route remounts (S-14). */
export interface ComposerDraftSnapshot {
  readonly draft: string;
  readonly attachments: readonly PendingAttachment[];
}

/**
 * Per-session store of unsent composer drafts (S-14).
 *
 * Root-scoped for the same reason as `PanesLayoutStore`: every
 * `ChatPanelComponent` is destroyed when the user leaves the chat route
 * (Kanban, settings, etc.) and recreated on return, so the draft signal it
 * owns dies with it. Keying by the pane's `sessionKey` (base project for the
 * primary pane, sessionId for additional split panes) gives each of the 1–4
 * panes its own isolated draft.
 *
 * The TEXT of a draft is also mirrored (debounced) to localStorage so it
 * survives an app restart, a crash or an auto-update (T-673). Attachments are
 * blobs and stay memory-only. Attachment preview object-URLs stay valid across
 * route changes because the document never reloads — `purge()` is the only
 * path that revokes them, for panes whose composer will never come back.
 */
const STORAGE_KEY = 'devia.composerDrafts';
const PERSIST_DEBOUNCE_MS = 400;
/** A pasted wall of text must not blow the localStorage quota. */
const MAX_PERSISTED_CHARS = 50_000;
/** Drafts of sessions that are gone must not pile up forever. */
const MAX_PERSISTED_KEYS = 50;

@Injectable({ providedIn: 'root' })
export class ComposerDraftStore {
  private readonly byKey = new Map<string, ComposerDraftSnapshot>();
  // Keys purged by a pane close whose composer is destroyed AFTERWARDS (the
  // container purges, then Angular tears the panel down and its destroy-save
  // fires) — without the tombstone that late save would resurrect the entry.
  // A `snapshot()` read reopens the key: only a remounting composer for the
  // same session ever reads it, which is exactly when saves become legit again.
  private readonly closed = new Set<string>();
  /** Draft text restored from the previous run, per key. */
  private persisted = new Map<string, string>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.persisted = this.readPersisted();
  }

  snapshot(key: string): ComposerDraftSnapshot | null {
    this.closed.delete(key);
    const live = this.byKey.get(key);
    if (live) return live;
    const text = this.persisted.get(key);
    if (text === undefined || text === '') return null;
    const restored: ComposerDraftSnapshot = { draft: text, attachments: [] };
    this.byKey.set(key, restored);
    return restored;
  }

  /** Upsert the draft for `key`. An empty snapshot deletes the entry so the
   *  store never accumulates blank drafts. Ignored for a purged key until a
   *  composer remounts on it (see `closed`). */
  save(key: string, snapshot: ComposerDraftSnapshot): void {
    if (!key || this.closed.has(key)) return;
    if (snapshot.draft === '' && snapshot.attachments.length === 0) {
      this.byKey.delete(key);
      this.forgetPersisted(key);
      return;
    }
    this.byKey.set(key, snapshot);
    if (snapshot.draft === '') this.forgetPersisted(key);
    else this.persistText(key, snapshot.draft);
  }

  /** Drop the entry WITHOUT revoking preview URLs — the live composer still
   *  owns the attachments (send path drains and disposes them itself). */
  clear(key: string): void {
    this.byKey.delete(key);
    this.forgetPersisted(key);
  }

  /** Drop the entry AND revoke its attachment preview URLs — for a closed
   *  pane/session whose composer will never remount to reclaim them. */
  purge(key: string): void {
    this.closed.add(key);
    this.forgetPersisted(key);
    const snap = this.byKey.get(key);
    if (!snap) return;
    for (const a of snap.attachments) if (a.previewUrl) URL.revokeObjectURL(a.previewUrl);
    this.byKey.delete(key);
  }

  // ── Persistence (T-673) ───────────────────────────────────────────────

  private persistText(key: string, text: string): void {
    this.persisted.delete(key); // re-insert last so the oldest key is the one evicted
    this.persisted.set(key, text.length > MAX_PERSISTED_CHARS ? text.slice(0, MAX_PERSISTED_CHARS) : text);
    this.schedulePersist();
  }

  private forgetPersisted(key: string): void {
    if (this.persisted.delete(key)) this.schedulePersist();
  }

  private schedulePersist(): void {
    if (this.persistTimer !== null) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.writePersisted();
    }, PERSIST_DEBOUNCE_MS);
  }

  private writePersisted(): void {
    try {
      const entries = [...this.persisted.entries()].slice(-MAX_PERSISTED_KEYS);
      if (entries.length === 0) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* storage unavailable or full: the in-memory draft still works */ }
  }

  private readPersisted(): Map<string, string> {
    const out = new Map<string, string>();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return out;
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string' && v !== '') out.set(k, v);
      }
    } catch { /* corrupt or unavailable: start clean */ }
    return out;
  }
}
