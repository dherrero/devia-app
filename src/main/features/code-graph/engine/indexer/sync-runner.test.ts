import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { readWriterLock } from '../db/writer-lock';
import { indexProject } from './orchestrator';
import { runSyncInWorker } from './sync-runner';

const workerEntry = path.join(__dirname, '__fixtures__', 'ts-sync-worker-shim.cjs');

let root: string;
let dataDir: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-sync-root-'));
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cg-sync-data-'));
  fs.writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;\n');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('runSyncInWorker', () => {
  it('applies the changes off the calling thread and releases the lock', async () => {
    await indexProject({ root, dataDir });
    fs.writeFileSync(path.join(root, 'b.ts'), 'export const b = 2;\n');

    const result = await runSyncInWorker({ root, dataDir }, workerEntry);

    expect(result).toMatchObject({ added: 1, modified: 0, deleted: 0, skippedBusy: false });
    expect(readWriterLock(dataDir)).toBeNull();
  }, 30_000);

  it('keeps the error code of a missing graph', async () => {
    await expect(runSyncInWorker({ root, dataDir }, workerEntry)).rejects.toMatchObject({ code: 'GRAPH_NOT_FOUND' });
  }, 30_000);
});
