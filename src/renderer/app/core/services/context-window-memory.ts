/**
 * S-123 — the context window each agent + model last reported, kept so the
 * footer can show a REAL limit before the current run reports one.
 */
import { isRealModel } from '../../../../shared/domain/model-name';

export type KnownContextWindows = Readonly<Record<string, number>>;

const STORAGE_KEY = 'devia.contextWindows';

const isWindow = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function loadContextWindows(): KnownContextWindows {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return Object.fromEntries(Object.entries(parsed ?? {}).filter((e): e is [string, number] => isWindow(e[1])));
  } catch {
    return {};
  }
}

export function rememberContextWindow(
  known: KnownContextWindows,
  agentId: string | undefined,
  model: string | undefined,
  window: number,
): KnownContextWindows {
  if (!agentId || !isRealModel(model) || !isWindow(window)) return known;
  const key = `${agentId}:${model}`;
  if (known[key] === window) return known;
  const next = { ...known, [key]: window };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* storage full or unavailable: keep it for this session only */
  }
  return next;
}

export function recallContextWindow(known: KnownContextWindows, agentId: string, model: string | null): number | null {
  return (model && known[`${agentId}:${model}`]) || null;
}
