import { execFile } from 'node:child_process';

const HEAD_TIMEOUT_MS = 5000;
const SHA = /^[0-9a-f]{40,64}$/;

/** HEAD commit of the repo at `cwd`; undefined for non-git folders, no commits or any error. */
export function gitHeadCommit(cwd: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    try {
      execFile(
        'git',
        ['rev-parse', 'HEAD'],
        { cwd, timeout: HEAD_TIMEOUT_MS, windowsHide: true },
        (err, stdout) => {
          if (err) return resolve(undefined);
          const sha = stdout.trim();
          resolve(SHA.test(sha) ? sha : undefined);
        },
      );
    } catch {
      resolve(undefined);
    }
  });
}

const DIFF_TIMEOUT_MS = 10_000;

/**
 * How many files differ between `from` and the working tree's HEAD; undefined for non-git folders,
 * an unknown commit (history rewritten) or any error.
 */
export function gitChangedFileCount(cwd: string, from: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    if (!SHA.test(from)) return resolve(undefined);
    try {
      execFile(
        'git',
        ['diff', '--name-only', from, 'HEAD'],
        { cwd, timeout: DIFF_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
        (err, stdout) => {
          if (err) return resolve(undefined);
          resolve(stdout.split('\n').filter((l) => l !== '').length);
        },
      );
    } catch {
      resolve(undefined);
    }
  });
}
