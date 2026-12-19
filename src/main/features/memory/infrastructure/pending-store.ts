import * as fs from 'node:fs';
import * as path from 'node:path';

import type { MemoryScope } from '../../../../shared/domain/memory';
import {
  PENDING_CAPS,
  normalizeProposalInput,
  type NormalizedProposal,
  type PendingProposal,
  type ProposalInput,
} from '../../../../shared/domain/memory-approval';
import { MemoryStore } from './memory-store';

interface PendingDoc {
  version: 1;
  nextId: number;
  proposals: PendingProposal[];
}

/** The pending file exists but cannot be read: nothing may be written over it. */
class PendingUnavailable extends Error {}

const EMPTY: PendingDoc = { version: 1, nextId: 1, proposals: [] };

/**
 * What agents proposed and the user has not decided yet (S-73). A file of its
 * own next to each memory store, NEVER inside it, so no recall path can read a
 * pending item. Another process writes it (the MCP server), so every call
 * reads from disk and writes by temp file + rename.
 */
export class PendingStore {
  private readonly layout: MemoryStore;

  constructor(private readonly deviaDir: () => string) {
    this.layout = new MemoryStore(deviaDir);
  }

  fileFor(scope: MemoryScope, projectPath?: string): string {
    const base = this.layout.fileFor(scope, projectPath);
    return scope === 'personal'
      ? path.join(path.dirname(base), 'memory-pending-global.json')
      : path.join(path.dirname(base), 'memory-pending.json');
  }

  list(scope: MemoryScope, projectPath?: string): PendingProposal[] {
    try {
      return this.read(scope, projectPath).proposals;
    } catch {
      return [];
    }
  }

  get(scope: MemoryScope, projectPath: string | undefined, id: string): PendingProposal | undefined {
    return this.list(scope, projectPath).find((p) => p.id === id);
  }

  add(
    scope: MemoryScope,
    projectPath: string | undefined,
    input: ProposalInput,
  ): { ok: true; proposal: PendingProposal; duplicate: boolean } | { ok: false; reason: 'full' | 'invalid' | 'unavailable' } {
    const normalized = normalizeProposalInput({ ...input, scope });
    if (!normalized.ok) return { ok: false, reason: 'invalid' };
    try {
      return this.locked(scope, projectPath, () => this.addLocked(scope, projectPath, normalized.value));
    } catch (err) {
      if (err instanceof PendingUnavailable) return { ok: false, reason: 'unavailable' };
      throw err;
    }
  }

  private addLocked(
    scope: MemoryScope,
    projectPath: string | undefined,
    value: NormalizedProposal,
  ): { ok: true; proposal: PendingProposal; duplicate: boolean } | { ok: false; reason: 'full' | 'invalid' | 'unavailable' } {
    const doc = this.read(scope, projectPath);
    const same = doc.proposals.find((p) => p.title === value.title && p.content === value.content);
    if (same) return { ok: true, proposal: same, duplicate: true };
    if (doc.proposals.length >= PENDING_CAPS.maxPerScope) return { ok: false, reason: 'full' };
    const proposal: PendingProposal = { ...value, id: `prop-${doc.nextId}`, createdAt: Date.now() };
    this.write(scope, projectPath, { ...doc, nextId: doc.nextId + 1, proposals: [...doc.proposals, proposal] });
    return { ok: true, proposal, duplicate: false };
  }

  remove(scope: MemoryScope, projectPath: string | undefined, ids: string[]): PendingProposal[] {
    try {
      return this.removeLocked(scope, projectPath, ids);
    } catch (err) {
      if (err instanceof PendingUnavailable) return [];
      throw err;
    }
  }

  private removeLocked(scope: MemoryScope, projectPath: string | undefined, ids: string[]): PendingProposal[] {
    return this.locked(scope, projectPath, () => {
      const doc = this.read(scope, projectPath);
      const wanted = new Set(ids);
      const removed = doc.proposals.filter((p) => wanted.has(p.id));
      if (removed.length === 0) return [];
      this.write(scope, projectPath, { ...doc, proposals: doc.proposals.filter((p) => !wanted.has(p.id)) });
      return removed;
    });
  }

  /**
   * Read-modify-write under a lock directory, so two processes cannot lose each
   * other's proposal. A lock older than 5 s belongs to a dead process and is
   * taken over; after 1 s of waiting the write goes ahead anyway (a stuck lock
   * must never block an agent, and a lost update is the lesser harm).
   */
  private locked<T>(scope: MemoryScope, projectPath: string | undefined, body: () => T): T {
    const lock = `${this.fileFor(scope, projectPath)}.lock`;
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    const deadline = Date.now() + 1000;
    let held = false;
    for (;;) {
      try {
        fs.mkdirSync(lock);
        held = true;
        break;
      } catch {
        try {
          if (Math.abs(Date.now() - fs.statSync(lock).mtimeMs) > 5000) fs.rmSync(lock, { recursive: true, force: true });
        } catch { /* the holder just released it */ }
        if (Date.now() > deadline) break;
        const until = Date.now() + 10;
        while (Date.now() < until) { /* short spin: writes are a few milliseconds */ }
      }
    }
    try {
      return body();
    } finally {
      if (held) {
        try { fs.rmSync(lock, { recursive: true, force: true }); } catch { /* nothing to do */ }
      }
    }
  }

  private read(scope: MemoryScope, projectPath?: string): PendingDoc {
    const file = this.fileFor(scope, projectPath);
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch (err) {
      // Only a file that does not exist is an empty queue. Any other failure must NOT read as
      // empty, or the next write would restart the ids and could overwrite what is there.
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY, proposals: [] };
      throw new PendingUnavailable();
    }
    try {
      return parseDoc(JSON.parse(raw));
    } catch {
      // Set the corrupt file aside so the next write starts clean; never throw.
      try { fs.renameSync(file, `${file}.corrupt`); } catch { /* nothing to do */ }
      return { ...EMPTY, proposals: [] };
    }
  }

  private write(scope: MemoryScope, projectPath: string | undefined, doc: PendingDoc): void {
    const file = this.fileFor(scope, projectPath);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }
}

function parseDoc(value: unknown): PendingDoc {
  if (value === null || typeof value !== 'object') throw new Error('not an object');
  const o = value as Record<string, unknown>;
  const list = Array.isArray(o['proposals']) ? o['proposals'] : [];
  const proposals: PendingProposal[] = [];
  let maxId = 0;
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p['id'] === 'string' ? p['id'] : '';
    const m = /^prop-(\d+)$/.exec(id);
    if (!m) continue;
    const n = normalizeProposalInput({ ...(p as object), scope: p['scope'] === 'personal' ? 'personal' : 'project', title: p['title'] } as ProposalInput);
    if (!n.ok) continue;
    maxId = Math.max(maxId, Number(m[1]));
    proposals.push({ ...n.value, id, createdAt: typeof p['createdAt'] === 'number' ? p['createdAt'] : 0 });
  }
  const given = o['nextId'];
  const nextId = typeof given === 'number' && Number.isSafeInteger(given) && given > maxId ? given : maxId + 1;
  return { version: 1, nextId, proposals: proposals.slice(0, PENDING_CAPS.maxPerScope) };
}
