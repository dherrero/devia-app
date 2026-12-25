import * as fs from 'node:fs';
import { UnsafeFileError } from '../../../shared/persistence/safe-file';
import * as path from 'node:path';

import type { MemoryObservationType, MemoryScope } from '../../../../shared/domain/memory';
import type { MemoryUseCase } from '../application/memory.use-case';

/**
 * One-shot cleanup for the retired memory approval gate (S-95).
 *
 * What agents proposed and the user never decided (`memory-pending*.json`) is promoted
 * into real memory, and the `unreviewed` flag of agent-written session summaries is
 * dropped. Self-contained on purpose: the queue code itself is gone. Never throws.
 */
export interface PendingMigrationResult {
  promoted: number;
  sessionsCleared: number;
}

const TYPES: ReadonlySet<string> = new Set(['decision', 'architecture', 'bugfix', 'pattern', 'config', 'discovery', 'learning', 'manual']);

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v : undefined;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Promote every proposal of one queue file, then remove the file. */
function drainQueue(file: string, scope: MemoryScope, projectKey: string | undefined, useCase: MemoryUseCase): number {
  if (!fs.existsSync(file)) return 0;
  const doc = readJson(file) as { proposals?: unknown } | undefined;
  const list = doc !== null && typeof doc === 'object' && Array.isArray(doc.proposals) ? doc.proposals : [];
  let promoted = 0;
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const title = str(p['title']);
    if (title === undefined) continue;
    try {
      const type = typeof p['type'] === 'string' && TYPES.has(p['type']) ? (p['type'] as MemoryObservationType) : 'manual';
      const project = str(p['project']);
      const topicKey = str(p['topicKey']);
      const sessionId = str(p['sessionId']);
      const agentId = str(p['agentId']);
      useCase.save({
        title,
        content: typeof p['content'] === 'string' ? p['content'] : '',
        type,
        scope,
        toolName: 'mem_save',
        ...(project !== undefined && { project }),
        ...(topicKey !== undefined && { topicKey }),
        ...(sessionId !== undefined && { sessionId }),
        ...(agentId !== undefined && { agentId }),
        ...(projectKey !== undefined && { projectPath: projectKey }),
      });
      promoted += 1;
    } catch (err: unknown) {
      if (err instanceof UnsafeFileError) throw err; // keep the pending file for the next start
      console.warn('[devia:memory] pending proposal skipped:', err instanceof Error ? err.message : String(err));
    }
  }
  try { fs.rmSync(file, { force: true }); } catch { /* retried on the next start */ }
  try { fs.rmSync(`${file}.lock`, { recursive: true, force: true }); } catch { /* nothing to do */ }
  return promoted;
}

/** Drop `unreviewed` from the sessions of one memory file; rewrites it only when needed. */
function clearUnreviewed(file: string): number {
  const doc = readJson(file) as { sessions?: unknown } | undefined;
  if (doc === undefined || doc === null || typeof doc !== 'object' || !Array.isArray(doc.sessions)) return 0;
  let cleared = 0;
  for (const s of doc.sessions) {
    if (s !== null && typeof s === 'object' && 'unreviewed' in s) {
      delete (s as Record<string, unknown>)['unreviewed'];
      cleared += 1;
    }
  }
  if (cleared > 0) {
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }
  return cleared;
}

export function migratePendingMemory(deviaDir: string, useCase: MemoryUseCase): PendingMigrationResult {
  const result: PendingMigrationResult = { promoted: 0, sessionsCleared: 0 };
  const run = (body: () => void): void => {
    try { body(); } catch (err: unknown) {
      console.warn('[devia:memory] pending migration step failed:', err instanceof Error ? err.message : String(err));
    }
  };

  // Personal scope. Clear the flag first (raw rewrite), then promote through the store.
  run(() => { result.sessionsCleared += clearUnreviewed(path.join(deviaDir, 'memory-global.json')); });
  run(() => { result.promoted += drainQueue(path.join(deviaDir, 'memory-pending-global.json'), 'personal', undefined, useCase); });

  // Project scope: `projects/<key>/`. The key is already what MemoryStore derives from a
  // path, and deriving it again leaves it unchanged, so it can stand in for the path.
  const projectsDir = path.join(deviaDir, 'projects');
  let keys: string[] = [];
  try { keys = fs.readdirSync(projectsDir); } catch { keys = []; }
  for (const key of keys) {
    run(() => { result.sessionsCleared += clearUnreviewed(path.join(projectsDir, key, 'memory.json')); });
    run(() => { result.promoted += drainQueue(path.join(projectsDir, key, 'memory-pending.json'), 'project', key, useCase); });
  }
  return result;
}
