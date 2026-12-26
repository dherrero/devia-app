import * as path from 'node:path';
import type { ConfigRepository } from '../../../shared/ports';
import { loadOwnJson, writeFileAtomic } from '../../../shared/persistence/safe-file';
import type { QueueItem } from '../../../../shared/domain/queue';
import type {
  QueueRepository,
  QueueRepositorySnapshot,
} from '../domain/ports';

interface PersistedProjectQueue {
  items: QueueItem[];
  paused: boolean;
}
interface PersistedQueues {
  /** 1 dropped everything but id, text, createdAt and origin. */
  version: 1 | 2;
  queues: Record<string, PersistedProjectQueue>;
}

const MODES: readonly unknown[] = ['plan', 'apply', 'apply-yolo'];
const STRING_FIELDS = ['displayText', 'baseProject', 'runKey', 'sessionId', 'agentIdOverride'] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Only known fields with the right type reach the runner. */
function readItem(raw: unknown): QueueItem | null {
  if (!isObject(raw) || typeof raw['id'] !== 'string' || typeof raw['text'] !== 'string') return null;
  const item: QueueItem = {
    id: raw['id'],
    text: raw['text'],
    createdAt: typeof raw['createdAt'] === 'number' ? raw['createdAt'] : Date.now(),
  };
  for (const key of STRING_FIELDS) {
    const value = raw[key];
    if (typeof value === 'string') item[key] = value;
  }
  if (MODES.includes(raw['mode'])) item.mode = raw['mode'] as NonNullable<QueueItem['mode']>;
  if (raw['origin'] === 'remote') item.origin = 'remote';
  if (raw['isolate'] === true) item.isolate = true;
  return item;
}

/** Dispatch defaults to apply, so an item whose mode was lost must wait for the user. */
function lostMode(raw: unknown, version: unknown): boolean {
  if (!isObject(raw)) return false;
  return raw['mode'] === undefined ? version !== 2 : !MODES.includes(raw['mode']);
}

/**
 * Durable storage for the per-project instruction queue.
 *
 * - Lives next to `state.json` in `~/.devia-app/` to follow the same
 *   single-folder-wipe pattern every other persisted concern uses.
 * - Writes are atomic (`writeFileAtomic`), and a file that cannot be
 *   understood is set aside instead of being written over.
 * - Saves are debounced ~200ms so a burst of mutations (drag reorder,
 *   shift-on-process-end) collapses into one fsync.
 * - `load()` is synchronous: the composition root needs the queue
 *   visible before the renderer subscribes to queue:changed.
 */
export class FsQueueRepository implements QueueRepository {
  private static readonly DEBOUNCE_MS = 200;
  private static readonly FILE_NAME = 'queues.json';

  private pending: ReadonlyMap<string, QueueRepositorySnapshot> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private unreadable = false;

  constructor(private readonly config: ConfigRepository) {}

  private filePath(): string {
    return path.join(this.config.deviaDir(), FsQueueRepository.FILE_NAME);
  }

  load(): Map<string, QueueRepositorySnapshot> {
    const out = new Map<string, QueueRepositorySnapshot>();
    let parsed: Record<string, unknown> | null;
    try {
      parsed = loadOwnJson(this.filePath(), (value) =>
        isObject(value) && isObject(value['queues']) ? value : null,
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[queue] load failed, the file is left untouched:', message);
      this.unreadable = true;
      return out;
    }
    if (!parsed) return out;

    for (const [projectName, raw] of Object.entries(parsed['queues'] as Record<string, unknown>)) {
      if (!isObject(raw) || !Array.isArray(raw['items'])) continue;
      const rawItems: unknown[] = raw['items'];
      const items = rawItems.map(readItem).filter((it): it is QueueItem => it !== null);
      const mustWait = rawItems.some((it) => lostMode(it, parsed['version']));
      out.set(projectName, { items, paused: !!raw['paused'] || (mustWait && items.length > 0) });
    }
    return out;
  }

  save(state: ReadonlyMap<string, QueueRepositorySnapshot>): void {
    this.pending = state;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      const snapshot = this.pending;
      this.pending = null;
      if (snapshot) this.writeNow(snapshot);
    }, FsQueueRepository.DEBOUNCE_MS);
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const snapshot = this.pending;
    this.pending = null;
    if (snapshot) this.writeNow(snapshot);
  }

  private writeNow(state: ReadonlyMap<string, QueueRepositorySnapshot>): void {
    if (this.unreadable) return;
    const queues: Record<string, PersistedProjectQueue> = {};
    for (const [project, snap] of state) {
      // Skip empty + unpaused queues to keep the file tidy.
      if (snap.items.length === 0 && !snap.paused) continue;
      queues[project] = { items: snap.items, paused: snap.paused };
    }
    const payload: PersistedQueues = { version: 2, queues };

    try {
      writeFileAtomic(this.filePath(), JSON.stringify(payload, null, 2));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[queue] save failed:', message);
    }
  }
}
