// Lets vitest run the real TypeScript worker entry inside a worker_thread.
require('tsx/cjs');
require('../sync-worker.ts');
