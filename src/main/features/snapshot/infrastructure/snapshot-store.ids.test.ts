import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SnapshotFeature } from '../../../../shared/domain/snapshot';
import { newSnapshotId, SnapshotStore } from './snapshot-store';

describe('SnapshotStore ids (S-108 Z2-18)', () => {
  let tmp: string;
  let deviaDir: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-snap-ids-'));
    deviaDir = path.join(tmp, '.devia-app');
    fs.mkdirSync(path.join(deviaDir, 'snapshots', 'mcp'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'keep.txt'), 'k');
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const store = () => new SnapshotStore(() => deviaDir);

  it.each([['..', '..'], ['mcp', '..'], ['mcp', '../../..'], ['nope', 'a'], ['mcp', '']])(
    'deletes nothing for feature "%s" and id "%s"',
    (feature, id) => {
      store().removeSnapshot(feature as SnapshotFeature, id);
      expect(fs.existsSync(path.join(tmp, 'keep.txt'))).toBe(true);
      expect(fs.existsSync(path.join(deviaDir, 'snapshots', 'mcp'))).toBe(true);
      expect(store().readManifestById(feature as SnapshotFeature, id)).toBeNull();
    },
  );

  it('accepts the ids it creates', () => {
    const id = newSnapshotId();
    expect(store().snapshotDir('mcp', id)).toBe(path.join(deviaDir, 'snapshots', 'mcp', id));
  });
});
