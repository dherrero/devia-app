/** S-117: a model served on the user's own machine or network (LM Studio and compatible servers). */

export const LOCAL_MODEL_PREFIX = 'local/';
/** Provider id Devia registers in each CLI for one run; distinct from any the user may have. */
export const LOCAL_PROVIDER_ID = 'devia-local';
export const DEFAULT_LOCAL_CONTEXT = 32768;
export const MIN_LOCAL_CONTEXT = 1024;
export const MAX_LOCAL_CONTEXT = 2_000_000;
export const MAX_LOCAL_MODELS = 200;
/** Env var carrying the token to the CLI, so it never appears in argv or in a file. */
export const LOCAL_TOKEN_ENV = 'DEVIA_LOCAL_API_KEY';
/** Sent when the server needs no token: every CLI refuses a provider without one. */
export const LOCAL_DUMMY_TOKEN = 'lm-studio';
/** Agents whose mapper can inject the local server; only these offer local models. */
export const LOCAL_MODEL_AGENTS: readonly string[] = [];

export interface LocalModelServer {
  baseUrl: string;
  token?: string;
  contextWindow: number;
  /** Ids reported by the server at the last successful test. */
  models: string[];
}

/** What one run needs to talk to the local server. */
export interface LocalRunModel {
  baseUrl: string;
  modelId: string;
  token: string;
  contextWindow: number;
}

/** Ids reach argv (through `cmd.exe` shims on Windows), so only an inert alphabet passes. */
const SAFE_MODEL_ID = /^[A-Za-z0-9_][A-Za-z0-9._:@/+-]{0,199}$/;

export function isSafeModelId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_MODEL_ID.test(id);
}

/** `http(s)` base without trailing slash or `/v1`; null when unusable. */
export function normalizeBaseUrl(raw: string): string | null {
  const text = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (!url.hostname || url.username || url.password || url.search || url.hash) return null;
  const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/i, '');
  return `${url.protocol}//${url.host}${path}`;
}

export function localModelId(model: string | null | undefined): string | null {
  if (!model?.startsWith(LOCAL_MODEL_PREFIX)) return null;
  return model.slice(LOCAL_MODEL_PREFIX.length) || null;
}

export function normalizeLocalModelServer(value: unknown): LocalModelServer | null {
  if (value === null || typeof value !== 'object') return null;
  const v = value as Partial<Record<keyof LocalModelServer, unknown>>;
  const baseUrl = typeof v.baseUrl === 'string' ? normalizeBaseUrl(v.baseUrl) : null;
  if (!baseUrl) return null;
  const token = typeof v.token === 'string' ? v.token.trim() : '';
  const context =
    typeof v.contextWindow === 'number' && Number.isFinite(v.contextWindow)
      ? Math.min(MAX_LOCAL_CONTEXT, Math.max(MIN_LOCAL_CONTEXT, Math.round(v.contextWindow)))
      : DEFAULT_LOCAL_CONTEXT;
  const models = Array.isArray(v.models) ? [...new Set(v.models.filter(isSafeModelId))].slice(0, MAX_LOCAL_MODELS) : [];
  return { baseUrl, ...(token && { token }), contextWindow: context, models };
}

export type ProbeFailure = 'invalid_url' | 'unreachable' | 'unauthorized' | 'bad_response';
export type ProbeResult = { ok: true; models: string[] } | { ok: false; reason: ProbeFailure };
