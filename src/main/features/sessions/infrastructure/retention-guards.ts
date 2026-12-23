import * as fs from 'node:fs';
import { retentionDays } from '../../../../shared/domain/session-retention';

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

/** Active session of every project in state.json, or `null` when that is unknowable. */
export function readProtectedSessionIds(stateFile: string): ReadonlySet<string> | null {
  const state = readObject(stateFile);
  if (state === undefined) return new Set();
  const projects = state?.['projects'];
  if (projects === null || typeof projects !== 'object' || Array.isArray(projects)) return null;
  const ids = new Set<string>();
  for (const info of Object.values(projects as Record<string, { activeSessionId?: unknown } | null>)) {
    if (typeof info?.activeSessionId === 'string') ids.add(info.activeSessionId);
  }
  return ids;
}
