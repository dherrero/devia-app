import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import type { LocalRunModel } from '../../../../shared/domain/local-model';

/** S-117: everything but the secrets — where Claude Code goes and which model each slot uses. */
function claudeLocalTarget(local: LocalRunModel): Record<string, string> {
  const model = local.modelId;
  return {
    ANTHROPIC_BASE_URL: local.baseUrl,
    ANTHROPIC_SMALL_FAST_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_USE_BEDROCK: '',
    CLAUDE_CODE_USE_VERTEX: '',
  };
}

export function claudeLocalEnv(local: LocalRunModel): Record<string, string> {
  return { ...claudeLocalTarget(local), ANTHROPIC_AUTH_TOKEN: local.token, ANTHROPIC_API_KEY: '' };
}

/**
 * The same target as a `--settings` file: an `env` block in the user's or the
 * project's settings would otherwise override the process environment and send
 * the run elsewhere. The token is not in it.
 */
export function writeClaudeLocalSettings(local: LocalRunModel, deviaDir: string): { path: string; cleanup(): void } | null {
  const file = path.join(deviaDir, 'tmp', `claude-local-${crypto.randomUUID()}.json`);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ env: claudeLocalTarget(local) }), { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[agents:claude] could not write the local model settings:', err instanceof Error ? err.message : String(err));
    return null;
  }
  return { path: file, cleanup: () => { try { fs.unlinkSync(file); } catch { /* already gone */ } } };
}
