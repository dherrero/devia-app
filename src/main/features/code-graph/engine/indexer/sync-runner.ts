import * as fs from 'node:fs';
import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import { readWriterLock } from '../db/writer-lock';
import type { SyncOptions, SyncResult } from './sync';
import type { SyncWorkerMessage } from './sync-worker';

/**
 * `syncProject` off the main thread: resolving and writing a few hundred files takes long
 * enough to freeze the window and every IPC call.
 */
export function runSyncInWorker(
  opts: SyncOptions,
  workerEntry = path.join(__dirname, 'sync-worker.js'),
): Promise<SyncResult> {
  const spawnedAt = Date.now();
  const worker = new Worker(workerEntry, { workerData: opts });
  let outcome: SyncWorkerMessage | undefined;
  let crash: Error | undefined;

  return new Promise<SyncResult>((resolve, reject) => {
    worker.on('message', (msg: SyncWorkerMessage) => (outcome = msg));
    worker.on('error', (err) => (crash = err));
    worker.on('exit', (exitCode) => {
      if (outcome?.type === 'done') return resolve(outcome.result);
      if (outcome) return reject(Object.assign(new Error(outcome.message), outcome.code ? { code: outcome.code } : {}));
      // Died without its `finally`: the lock it took would look alive until it goes stale.
      const lock = readWriterLock(opts.dataDir);
      if (lock?.owner === 'sync' && lock.pid === process.pid && lock.since >= spawnedAt) {
        fs.rmSync(path.join(opts.dataDir, 'writer.lock'), { force: true });
      }
      reject(new Error(`Sync worker crashed (exit code ${exitCode})${crash ? `: ${crash.message}` : ''}`));
    });
  });
}
