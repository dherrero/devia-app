import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { DEVIA_COAUTHOR_TRAILER } from '../../../../shared/domain/coauthor';
import type { LocalRunModel } from '../../../../shared/domain/local-model';
import { claudeLocalSettings } from './local';

/**
 * The `--settings` file of one run: the local model redirect (S-117) and Devia's
 * co-author signature (S-121). Both go in one file — Claude Code takes one flag.
 */
export function writeClaudeRunSettings(
  parts: { local?: LocalRunModel; coauthor: boolean },
  deviaDir: string,
): { path: string; cleanup(): void } | null {
  const settings = {
    ...(parts.local && claudeLocalSettings(parts.local)),
    ...(parts.coauthor && { attribution: { commit: DEVIA_COAUTHOR_TRAILER, pr: DEVIA_COAUTHOR_TRAILER } }),
  };
  const file = path.join(deviaDir, 'tmp', `claude-run-${crypto.randomUUID()}.json`);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(settings), { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[agents:claude] could not write the run settings:', err instanceof Error ? err.message : String(err));
    return null;
  }
  return { path: file, cleanup: () => { try { fs.unlinkSync(file); } catch { /* already gone */ } } };
}
