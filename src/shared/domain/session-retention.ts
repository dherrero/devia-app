/**
 * S-104: automatic deletion of old sessions. Pure rules; a `null` number of days
 * always means "delete nothing".
 */
export interface SessionRetentionSettings {
  enabled: boolean;
  days: number;
}

export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 3650;

export const DEFAULT_SESSION_RETENTION: Readonly<SessionRetentionSettings> = Object.freeze({
  enabled: true,
  days: 30,
});

/** What Settings shows: a setting the cleanup would ignore reads as off. */
export function normalizeSessionRetention(raw: unknown): SessionRetentionSettings {
  const days = retentionDays(raw);
  if (days !== null) return { enabled: true, days };
  const stored = (raw as Partial<SessionRetentionSettings> | null | undefined)?.days;
  const usable = retentionDays({ enabled: true, days: stored }) ?? DEFAULT_SESSION_RETENTION.days;
  return { enabled: false, days: usable };
}

/**
 * Days after which an unused session is deleted. An absent setting means the
 * default; a malformed one never falls back to deleting.
 */
export function retentionDays(raw: unknown): number | null {
  if (raw === undefined) return DEFAULT_SESSION_RETENTION.days;
  if (raw === null || typeof raw !== 'object') return null;
  const { enabled, days } = raw as Partial<Record<keyof SessionRetentionSettings, unknown>>;
  if (enabled !== true || typeof days !== 'number' || !Number.isInteger(days)) return null;
  return days >= MIN_RETENTION_DAYS && days <= MAX_RETENTION_DAYS ? days : null;
}
