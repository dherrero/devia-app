import { execFileSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

function git(cwd: string, args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 16 * 1024 * 1024,
    ...(env ? { env } : {}),
  }).trim();
}

/** HEAD sha, or `<sha>+<tree>` when the working tree (tracked or not, minus ignored files) differs from HEAD. */
export function treeIdentity(cwd: string): string | undefined {
  try {
    const sha = git(cwd, ['rev-parse', 'HEAD']);
    if (!sha) return undefined;
    const headTree = git(cwd, ['rev-parse', 'HEAD^{tree}']);
    const index = path.join(os.tmpdir(), `devia-tree-index-${crypto.randomUUID()}`);
    try {
      const env = { ...process.env, GIT_INDEX_FILE: index };
      git(cwd, ['read-tree', 'HEAD'], env);
      git(cwd, ['add', '-A'], env);
      const tree = git(cwd, ['write-tree'], env);
      return tree === headTree ? sha : `${sha}+${tree.slice(0, 12)}`;
    } finally {
      fs.rmSync(index, { force: true });
    }
  } catch {
    return undefined;
  }
}
