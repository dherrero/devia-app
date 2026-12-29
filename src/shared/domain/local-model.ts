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
export const LOCAL_MODEL_AGENTS: readonly string[] = ['pi', 'opencode', 'claude', 'codex'];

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
// 194 = the 200 a stored model preference allows, minus `local/`: longer, and it would be dropped for the cloud default.
const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,193}$/;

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

/**
 * One server per agent (S-118). `legacy` is the single server older versions
 * stored: it fills the agents that have none of their own.
 */
export function normalizeAgentLocalServers(value: unknown, legacy?: unknown): Record<string, LocalModelServer> {
  const map = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const fallback = normalizeLocalModelServer(legacy);
  const servers: Record<string, LocalModelServer> = {};
  for (const agentId of LOCAL_MODEL_AGENTS) {
    const server = normalizeLocalModelServer(map[agentId]) ?? fallback;
    if (server) servers[agentId] = { ...server };
  }
  return servers;
}

export type ProbeFailure = 'invalid_url' | 'unreachable' | 'unauthorized' | 'bad_response';
export type ProbeResult =
  /** `loadedContext`: context each loaded model was loaded with, when the server says (LM Studio). */
  | { ok: true; models: string[]; loadedContext?: Record<string, number> }
  | { ok: false; reason: ProbeFailure };

export type LocalModelError = 'noServer' | 'modelMissing' | 'agentUnsupported';

export type LocalRunResolution =
  | { kind: 'cloud' }
  | { kind: 'local'; run: LocalRunModel }
  | { kind: 'error'; reason: LocalModelError };

/** A `local/` model never falls back to the cloud: it runs locally or not at all. */
export function resolveLocalRun(
  server: LocalModelServer | undefined,
  agentId: string,
  model: string | null | undefined,
): LocalRunResolution {
  if (!model?.startsWith(LOCAL_MODEL_PREFIX)) return { kind: 'cloud' };
  if (!LOCAL_MODEL_AGENTS.includes(agentId)) return { kind: 'error', reason: 'agentUnsupported' };
  if (!server) return { kind: 'error', reason: 'noServer' };
  const modelId = localModelId(model);
  if (!modelId || !server.models.includes(modelId)) return { kind: 'error', reason: 'modelMissing' };
  return {
    kind: 'local',
    run: { baseUrl: server.baseUrl, modelId, token: server.token || LOCAL_DUMMY_TOKEN, contextWindow: server.contextWindow },
  };
}

/** The agent's model list plus the local server's, when the agent can use them. */
export function withLocalModels(
  agentId: string,
  models: readonly { id: string; label: string }[],
  server: LocalModelServer | undefined,
): { id: string; label: string }[] {
  if (!server || !LOCAL_MODEL_AGENTS.includes(agentId)) return [...models];
  return [
    ...models,
    ...server.models.map((m) => ({ id: `${LOCAL_MODEL_PREFIX}${m}`, label: `${m} (local)` })),
  ];
}

/** `provider/model` for the CLIs that pick a model that way. */
export function localProviderModel(run: LocalRunModel): string {
  return `${LOCAL_PROVIDER_ID}/${run.modelId}`;
}

export function localMaxOutput(run: LocalRunModel): number {
  return Math.min(8192, Math.floor(run.contextWindow / 4));
}

/** The OpenAI-style base the CLIs expect. */
export function localOpenAiUrl(run: LocalRunModel): string {
  return `${run.baseUrl}/v1`;
}
