import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { liveProcessCount, SPAWN_IN_GROUP, terminateTree, trackProcess, waitForProcesses } from './process-tree';

const alive = (pid: number): boolean => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

describe.skipIf(process.platform === 'win32')('process trees', () => {
  it('kills a grandchild that ignores SIGTERM', async () => {
    const child = spawn('sh', ['-c', 'trap "" TERM; sleep 30 & echo $!; wait'], {
      detached: SPAWN_IN_GROUP, stdio: ['ignore', 'pipe', 'ignore'],
    });
    trackProcess(child);
    const grandchild = await new Promise<number>((resolve) => child.stdout!.once('data', (d) => resolve(Number(String(d).trim()))));

    terminateTree(child, 100);
    await waitForProcesses(3_000);

    expect(liveProcessCount()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(alive(grandchild)).toBe(false);
  });
});
