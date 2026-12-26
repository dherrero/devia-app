import { parentPort, workerData } from 'node:worker_threads';
import { syncProject, type SyncOptions, type SyncResult } from './sync';

export type SyncWorkerMessage =
  | { type: 'done'; result: SyncResult }
  | { type: 'error'; message: string; code?: string };

function startWorker(): void {
  const port = parentPort;
  if (!port) return;
  const post = (msg: SyncWorkerMessage): void => port.postMessage(msg);
  syncProject(workerData as SyncOptions)
    .then((result) => post({ type: 'done', result }))
    .catch((err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err));
      const code = (e as { code?: unknown }).code;
      post({ type: 'error', message: e.message, ...(typeof code === 'string' && { code }) });
    })
    .finally(() => port.close());
}

startWorker();
