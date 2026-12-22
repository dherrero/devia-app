import { Injectable } from '@angular/core';

/**
 * Sent-message history per project (S-101), for the ↑/↓ recall in the composer.
 *
 * Keyed by the BASE project, not the pane/session: "Nueva sesión" must not
 * wipe it and split panes of one project share it. Persisted in localStorage
 * like the drafts. Also holds the single "Ctrl+C stash" slot per project
 * (memory only): the text the user cleared, recoverable with ↑.
 */
const STORAGE_KEY = 'devia.composerHistory';
const MAX_PER_PROJECT = 100;
/** A pasted wall of text must not blow the localStorage quota. */
const MAX_CHARS = 50_000;
/** Histories of projects that are gone must not pile up forever. */
const MAX_PROJECTS = 20;

@Injectable({ providedIn: 'root' })
export class ComposerHistoryStore {
  /** Insertion order = recency of use (oldest project first). */
  private readonly byProject = new Map<string, string[]>();
  private readonly stashes = new Map<string, string>();

  constructor() {
    this.read();
  }

  /** Sent messages for `project`, oldest → newest. */
  entries(project: string): readonly string[] {
    return this.byProject.get(project) ?? [];
  }

  add(project: string, text: string): void {
    if (!project || text.trim() === '') return;
    const clipped = text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text;
    const list = this.byProject.get(project) ?? [];
    if (list.at(-1) === clipped) return;
    // Re-insert so this project becomes the most recently used.
    this.byProject.delete(project);
    list.push(clipped);
    if (list.length > MAX_PER_PROJECT) list.splice(0, list.length - MAX_PER_PROJECT);
    this.byProject.set(project, list);
    while (this.byProject.size > MAX_PROJECTS) {
      const oldest = this.byProject.keys().next().value;
      if (oldest === undefined) break;
      this.byProject.delete(oldest);
    }
    this.write();
  }

  stash(project: string, text: string): void {
    if (!project || text === '') return;
    this.stashes.set(project, text);
  }

  hasStash(project: string): boolean {
    return this.stashes.has(project);
  }

  takeStash(project: string): string | null {
    const text = this.stashes.get(project) ?? null;
    this.stashes.delete(project);
    return text;
  }

  private write(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(this.byProject)));
    } catch { /* storage unavailable or full: the in-memory history still works */ }
  }

  private read(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      for (const [project, value] of Object.entries(parsed as Record<string, unknown>)) {
        if (!Array.isArray(value)) continue;
        const list = value.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
        if (list.length > 0) this.byProject.set(project, list.slice(-MAX_PER_PROJECT));
      }
    } catch { /* corrupt or unavailable: start clean */ }
  }
}
