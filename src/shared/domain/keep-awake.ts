/** S-103: rules of the "keep computer awake" switch. */
export interface KeepAwakeStatus {
  enabled: boolean;
  scheduledRoutines: boolean;
  telegram: boolean;
}

export type KeepAwakeWarning = 'routines' | 'routines_remote' | 'remote';

/** An untouched switch follows what needs the computer awake, evaluated live. */
export function resolveKeepAwake(
  explicit: boolean | undefined,
  telegramEnabled: boolean,
  scheduledRoutines: boolean,
): boolean {
  return explicit ?? (telegramEnabled || scheduledRoutines);
}

export function isScheduledRoutine(r: { enabled: boolean; nextRunAt: number | null }): boolean {
  return r.enabled && r.nextRunAt !== null;
}

export function keepAwakeWarning(s: KeepAwakeStatus): KeepAwakeWarning | null {
  if (s.enabled) return null;
  if (s.scheduledRoutines) return s.telegram ? 'routines_remote' : 'routines';
  return s.telegram ? 'remote' : null;
}
