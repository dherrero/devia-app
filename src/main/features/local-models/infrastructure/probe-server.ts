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
