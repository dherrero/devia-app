import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import type { FileReadResult } from '../../../../shared/domain/file-editor';
import { ElectronApiService } from '../../core/services/electron-api.service';

export interface EditorTab {
  project: string;
  path: string;
  content: string;
  savedContent: string;
  mtimeMs: number;
  conflict: boolean;
  error: string | null;
}

export interface EditorOpenError {
  path: string;
  reason: Extract<FileReadResult, { ok: false }>['reason'];
}

const keyOf = (project: string, path: string): string => `${project}\0${path}`;
const tabKey = (t: EditorTab): string => keyOf(t.project, t.path);

@Injectable({ providedIn: 'root' })
export class EditorTabsService {
  private readonly api = inject(ElectronApiService);

  private readonly _tabs = signal<EditorTab[]>([]);
  private readonly activeKey = signal<string | null>(null);
  private readonly _openError = signal<EditorOpenError | null>(null);
  private readonly opening = new Map<string, Promise<void>>();
  private readonly _focusRequest = signal(0);
  private readonly _savedCount = signal(0);

  readonly tabs = this._tabs.asReadonly();
  readonly openError = this._openError.asReadonly();
  /** Bumps on every successful open (new or already open): the chat panel switches to the editor view on it. */
  readonly focusRequest = this._focusRequest.asReadonly();
  /** Bumps after each successful save: the file tree and git state refresh on it. */
  readonly savedCount = this._savedCount.asReadonly();
  constructor() {
    // Main asks the user before letting go of unsaved files.
    const hold = (event: BeforeUnloadEvent): void => {
      if (!this.hasUnsaved()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', hold);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('beforeunload', hold));
  }

  readonly activeTab = computed(() => this._tabs().find((t) => tabKey(t) === this.activeKey()) ?? null);

  hasUnsaved(): boolean {
    return this._tabs().some((t) => this.dirty(t));
  }

  dirty(tab: EditorTab): boolean {
    return tab.content !== tab.savedContent;
  }

  activate(project: string, path: string): void {
    this.activeKey.set(keyOf(project, path));
  }

  open(project: string, path: string): Promise<void> {
    const key = keyOf(project, path);
    const pending = this.opening.get(key);
    if (pending) return pending;
    const work = this.doOpen(project, path, key).finally(() => this.opening.delete(key));
    this.opening.set(key, work);
    return work;
  }

  private async doOpen(project: string, path: string, key: string): Promise<void> {
    if (this._tabs().some((t) => tabKey(t) === key)) {
      this._openError.set(null);
      this.activeKey.set(key);
      this._focusRequest.update((n) => n + 1);
      return;
    }
    const res = await this.api.readFile(project, path);
    if (!res.ok) {
      this._openError.set({ path, reason: res.reason });
      return;
    }
    this._openError.set(null);
    this._tabs.update((tabs) => [
      ...tabs,
      { project, path, content: res.content, savedContent: res.content, mtimeMs: res.mtimeMs, conflict: false, error: null },
    ]);
    this.activeKey.set(key);
    this._focusRequest.update((n) => n + 1);
  }

  edit(project: string, path: string, content: string): void {
    this.patch(project, path, { content });
  }

  async save(project: string, path: string): Promise<void> {
    const tab = this.find(project, path);
    if (!tab) return;
    const sent = tab.content;
    const res = await this.api.writeFile(project, path, sent, tab.mtimeMs);
    if (res.ok) {
      this.patch(project, path, { savedContent: sent, mtimeMs: res.mtimeMs, conflict: false, error: null });
      this._savedCount.update((n) => n + 1);
    } else if (res.reason === 'conflict') {
      this.patch(project, path, { conflict: true, error: null });
    } else {
      this.patch(project, path, { error: res.reason });
    }
  }

  async reload(project: string, path: string): Promise<void> {
    const res = await this.api.readFile(project, path);
    if (!res.ok) {
      this.patch(project, path, { error: res.reason });
      return;
    }
    this.patch(project, path, {
      content: res.content,
      savedContent: res.content,
      mtimeMs: res.mtimeMs,
      conflict: false,
      error: null,
    });
  }

  async keepMine(project: string, path: string): Promise<void> {
    const res = await this.api.readFile(project, path);
    if (!res.ok) {
      this.patch(project, path, { error: res.reason });
      return;
    }
    this.patch(project, path, { mtimeMs: res.mtimeMs, conflict: false, error: null });
    await this.save(project, path);
  }

  close(project: string, path: string, opts: { force?: boolean } = {}): boolean {
    const tabs = this._tabs();
    const idx = tabs.findIndex((t) => t.project === project && t.path === path);
    const tab = tabs[idx];
    if (!tab) return true;
    if (this.dirty(tab) && !opts.force) return false;
    const key = keyOf(project, path);
    const rest = tabs.filter((_, i) => i !== idx);
    this._tabs.set(rest);
    if (this.activeKey() === key) {
      const next = rest[Math.min(idx, rest.length - 1)];
      this.activeKey.set(next ? tabKey(next) : null);
    }
    return true;
  }

  private find(project: string, path: string): EditorTab | undefined {
    return this._tabs().find((t) => t.project === project && t.path === path);
  }

  private patch(project: string, path: string, change: Partial<EditorTab>): void {
    this._tabs.update((tabs) =>
      tabs.map((t) => (t.project === project && t.path === path ? { ...t, ...change } : t)),
    );
  }
}
