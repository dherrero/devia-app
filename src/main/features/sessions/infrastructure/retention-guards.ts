import * as fs from 'node:fs';
import { retentionDays } from '../../../../shared/domain/session-retention';
import { writeJsonAtomic } from '../../../shared/ui-rendezvous';

/** `undefined` = no file; `null` = a file we cannot read or understand. */
function readObject(file: string): Record<string, unknown> | null | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch (err: unknown) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null;
  }
}

/**
 * Reads the config file itself: `ConfigRepository` falls back to the defaults on
 * a broken file, which would re-enable a deletion the user had turned off.
 */
export function loadRetentionDays(configFile: string): number | null {
  const config = readObject(configFile);
  if (config === null) return null;
  return retentionDays(config?.['sessionRetention']);
}

/** `[project, active session]` pairs of state.json, or `null` when that is unknowable. */
function readActiveByProject(stateFile: string): Array<[string, string]> | null {
  const state = readObject(stateFile);
  if (state === undefined) return [];
  const projects = state?.['projects'];
  if (projects === null || typeof projects !== 'object' || Array.isArray(projects)) return null;
  const out = activeIn(projects, '');
  // The workspaces that are not open keep their projects aside.
  const others = (state?.['workspaces'] ?? {}) as Record<string, { projects?: object } | null>;
  for (const [root, saved] of Object.entries(others)) out.push(...activeIn(saved?.projects ?? {}, `${root}\n`));
  return out;
}

function activeIn(projects: object, prefix: string): Array<[string, string]> {
  return Object.entries(projects as Record<string, { activeSessionId?: unknown } | null>)
    .flatMap(([name, info]): Array<[string, string]> =>
      typeof info?.activeSessionId === 'string' ? [[PANE_KEY_RE.test(name) ? name : prefix + name, info.activeSessionId]] : []);
}

export function readProtectedSessionIds(stateFile: string): ReadonlySet<string> | null {
  const active = readActiveByProject(stateFile);
  return active && new Set(active.map(([, id]) => id));
}

/** Split-pane records are keyed by a session id instead of a project path. */
const PANE_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The sessions cleanup must spare: the active ones now plus the last one seen
 * for each project. state.json alone is not enough, since a project whose folder
 * is missing (unmounted drive, another workspace) is dropped on the next save.
 * `null` = unknown, delete nothing.
 */
export function rememberActiveSessions(stateFile: string, ledgerFile: string): ReadonlySet<string> | null {
  const active = readActiveByProject(stateFile);
  const stored = readObject(ledgerFile);
  if (!active || stored === null) return null;
  const ledger: Record<string, unknown> = { ...stored };
  for (const [project, id] of active) {
    if (!PANE_KEY_RE.test(project)) ledger[project] = id;
  }
  try {
    writeJsonAtomic(ledgerFile, ledger);
  } catch {
    return null;
  }
  const remembered = Object.values(ledger).filter((id): id is string => typeof id === 'string');
  return new Set([...active.map(([, id]) => id), ...remembered]);
}
