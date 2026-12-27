import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { LOCAL_DUMMY_TOKEN, LOCAL_TOKEN_ENV, type LocalRunModel } from '../../../../shared/domain/local-model';

/** Each of these sends Claude Code to a cloud provider instead of `ANTHROPIC_BASE_URL`. */
const PROVIDER_SWITCHES = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_GATEWAY',
] as const;

/** S-117: everything but the local token — where Claude Code goes, which model each slot uses, and no cloud credential. */
function claudeLocalTarget(local: LocalRunModel): Record<string, string> {
  const model = local.modelId;
  return {
    ANTHROPIC_BASE_URL: local.baseUrl,
    ANTHROPIC_API_KEY: '',
    ANTHROPIC_CUSTOM_HEADERS: '',
    ANTHROPIC_SMALL_FAST_MODEL: model,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
    ANTHROPIC_DEFAULT_SONNET_MODEL: model,
    ANTHROPIC_DEFAULT_OPUS_MODEL: model,
    CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    ...Object.fromEntries(PROVIDER_SWITCHES.map((name) => [name, ''])),
  };
}

export function claudeLocalEnv(local: LocalRunModel): Record<string, string> {
  return { ...claudeLocalTarget(local), ANTHROPIC_AUTH_TOKEN: local.token, [LOCAL_TOKEN_ENV]: local.token };
}

/**
 * Prints the local token from the environment. It also replaces any
 * `apiKeyHelper` of the user's, whose cloud key would otherwise be sent too.
 * The Windows form expands late, so nothing in the token is read as a command.
 */
function keyHelper(local: LocalRunModel): string {
  if (local.token === LOCAL_DUMMY_TOKEN) return `echo ${LOCAL_DUMMY_TOKEN}`;
  return process.platform === 'win32'
    ? `cmd /d /v:on /c "echo !${LOCAL_TOKEN_ENV}!"`
    : `printf %s "$${LOCAL_TOKEN_ENV}"`;
}

/**
 * The same target as a `--settings` file: `env` in the user's or the project's
 * settings overrides the process environment, so every credential and provider
 * switch is set here too. A real token is not in it — the helper hands it over.
 */
function claudeLocalSettings(local: LocalRunModel): object {
  const authToken = local.token === LOCAL_DUMMY_TOKEN ? LOCAL_DUMMY_TOKEN : '';
  return { apiKeyHelper: keyHelper(local), env: { ...claudeLocalTarget(local), ANTHROPIC_AUTH_TOKEN: authToken } };
}

export function writeClaudeLocalSettings(local: LocalRunModel, deviaDir: string): { path: string; cleanup(): void } | null {
  const file = path.join(deviaDir, 'tmp', `claude-local-${crypto.randomUUID()}.json`);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(claudeLocalSettings(local)), { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    console.warn('[agents:claude] could not write the local model settings:', err instanceof Error ? err.message : String(err));
    return null;
  }
  return { path: file, cleanup: () => { try { fs.unlinkSync(file); } catch { /* already gone */ } } };
}
