import * as crypto from 'node:crypto';
import * as fs from 'node:fs';

import type {
  SnapshotFeature,
  SnapshotRestoreResult,
} from '../../../../shared/domain/snapshot';
import type { SnapshotEntry } from '../../../../shared/domain/snapshot';
import { readLink, SnapshotStore } from '../infrastructure/snapshot-store';
import type { SnapshotCreateUseCase } from './snapshot-create.use-case';
import { writeFileAtomic } from '../../../shared/persistence/safe-file';
import { mainText } from '../../../shared/i18n/main-text';

export interface RestoreOptions {
  /**
   * Drift protection, on unless the caller passes `false`: an entry changed (or
   * a created file filled) since the snapshot is reported under `drift` and kept.
   * The undo toast, clicked seconds after the operation, turns it off.
   */
  readonly safe?: boolean;
}

type Drift = { path: string; currentSha256: string; snapshotSha256: string };
type Failure = { path: string; error: string };

/**
 * Reverts every file and link in a snapshot to its captured state, after taking
 * a snapshot of the current one.
 *
 * Entries marked `existed: false` at capture are deleted again — that's how we
 * undo a destructive op that created new files.
 */
export class SnapshotRestoreUseCase {
  constructor(
    private readonly store: SnapshotStore,
    private readonly backup?: Pick<SnapshotCreateUseCase, 'execute'>,
  ) {}

  execute(
    feature: SnapshotFeature,
    id: string,
    options: RestoreOptions = {},
  ): SnapshotRestoreResult {
    const manifest = this.store.readManifestById(feature, id);
    if (!manifest) {
      return {
        restored: [],
        drift: [],
        failed: [{ path: id, error: 'Snapshot no encontrado' }],
      };
    }

    const safe = options.safe !== false;
    const restored: string[] = [];
    const drift: Drift[] = [];
    const failed: Failure[] = [];

    // Read everything first: the backup below may let retention prune this snapshot.
    const contents = new Map<SnapshotEntry, Buffer>();
    for (const entry of manifest.entries) {
      try {
        const buf = this.store.readEntryContent(manifest.feature, manifest.id, entry);
        if (buf) contents.set(entry, buf);
      } catch (err) {
        failed.push({ path: entry.path, error: errorText(err) });
      }
    }
    try {
      this.backup?.execute({
        feature: manifest.feature,
        reason: `before restoring ${manifest.id}`,
        paths: manifest.entries.map((e) => e.path),
        ...(manifest.projectPath !== undefined && { projectPath: manifest.projectPath }),
      }, manifest.id);
    } catch (err) {
      return { restored, drift, failed: [{ path: id, error: errorText(err) }] };
    }

    for (const entry of manifest.entries) {
      if (failed.some((f) => f.path === entry.path)) continue;
      try {
        if (entry.directory) continue;
        if (entry.linkTarget !== undefined) {
          if (readLink(entry.path) === entry.linkTarget) continue;
          if (readLink(entry.path) !== null) fs.unlinkSync(entry.path);
          fs.symlinkSync(entry.linkTarget, entry.path, process.platform === 'win32' ? 'junction' : 'dir');
          restored.push(entry.path);
        } else if (entry.existed && entry.sha256) {
          const current = currentSha256(entry.path);
          if (current === entry.sha256) {
            restored.push(entry.path);
            continue;
          }
          if (safe && current !== null) {
            drift.push({ path: entry.path, currentSha256: current, snapshotSha256: entry.sha256 });
            continue;
          }
          const buf = contents.get(entry);
          if (!buf) {
            failed.push({ path: entry.path, error: mainText('main.snapshot.emptyBlob') });
            continue;
          }
          writeFileAtomic(entry.path, buf);
          restored.push(entry.path);
        } else if (manifest.version === 2 && readLink(entry.path) !== null) {
          fs.unlinkSync(entry.path);
          restored.push(entry.path);
        } else {
          // Re-delete files the destructive op created.
          const current = currentSha256(entry.path);
          if (current === null) continue;
          if (safe) {
            drift.push({ path: entry.path, currentSha256: current, snapshotSha256: '' });
            continue;
          }
          fs.rmSync(entry.path, { force: true });
          restored.push(entry.path);
        }
      } catch (err) {
        failed.push({ path: entry.path, error: errorText(err) });
      }
    }

    return { restored, drift, failed };
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function currentSha256(p: string): string | null {
  try {
    const stat = fs.statSync(p);
    if (!stat.isFile()) return null;
    return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  } catch {
    return null;
  }
}
