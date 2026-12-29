import { isSafeModelId, MAX_LOCAL_MODELS, normalizeBaseUrl, type ProbeResult } from '../../../../shared/domain/local-model';

const MAX_BODY_BYTES = 1_000_000;

export type ProbeFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Ask an OpenAI-compatible server which chat models it serves. */
export async function probeLocalServer(
  baseUrl: string,
  token?: string,
  timeoutMs = 3000,
  fetchImpl: ProbeFetch = fetch,
): Promise<ProbeResult> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) return { ok: false, reason: 'invalid_url' };
  let status: number;
  let body: string | null;
  try {
    const res = await fetchImpl(`${base}/v1/models`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      // A redirect would carry the token to a host the user did not name.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = res.status;
    body = await readCapped(res);
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
  if (status === 401 || status === 403) return { ok: false, reason: 'unauthorized' };
  const data = status === 200 && body !== null ? parseData(body) : null;
  if (!data) return { ok: false, reason: 'bad_response' };
  const ids = data
    .map((m) => (m as { id?: unknown } | null)?.id)
    .filter(isSafeModelId)
    // Embedding models are served by the same list but cannot hold a conversation.
    .filter((id) => !/embed/i.test(id));
  return { ok: true, models: [...new Set(ids)].slice(0, MAX_LOCAL_MODELS) };
}

/** LM Studio only: the context each loaded model was loaded with. Empty when the server cannot say. */
export async function probeLoadedContexts(
  baseUrl: string,
  token?: string,
  timeoutMs = 3000,
  fetchImpl: ProbeFetch = fetch,
): Promise<Record<string, number>> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) return {};
  try {
    const res = await fetchImpl(`${base}/api/v1/models`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = res.status === 200 ? await readCapped(res) : null;
    const models = body === null ? null : (JSON.parse(body) as { models?: unknown } | null)?.models;
    if (!Array.isArray(models)) return {};
    const found: [string, number][] = [];
    for (const model of models as ({ key?: unknown; loaded_instances?: unknown } | null)[]) {
      const key = model?.key;
      if (!isSafeModelId(key) || !Array.isArray(model?.loaded_instances)) continue;
      const lengths = (model.loaded_instances as ({ config?: { context_length?: unknown } } | null)[])
        .map((i) => i?.config?.context_length)
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0);
      if (lengths.length) found.push([key, Math.min(...lengths)]);
    }
    return Object.fromEntries(found);
  } catch {
    return {};
  }
}

export async function probeLoadedContext(
  baseUrl: string,
  modelId: string,
  token?: string,
  timeoutMs = 3000,
  fetchImpl: ProbeFetch = fetch,
): Promise<number | null> {
  const loaded = await probeLoadedContexts(baseUrl, token, timeoutMs, fetchImpl);
  return Object.hasOwn(loaded, modelId) ? (loaded[modelId] ?? null) : null;
}

/** Null when the body is over the cap. */
async function readCapped(res: Response): Promise<string | null> {
  if (!res.body) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseData(body: string): unknown[] | null {
  try {
    const data = (JSON.parse(body) as { data?: unknown } | null)?.data;
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}
