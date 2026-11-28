/**
 * T-680 — the app was closed (or crashed) while a run was active: the transcript on
 * disk ends with the user's message and no reply, with no trace that anything was
 * interrupted. On load, such a tail gets a system marker so the user sees what
 * happened and can retry. Pure, so it unit-tests in isolation.
 */

interface TailMessage {
  id?: string;
  role: string;
  kind?: string;
  text?: string;
}

/** True when the last real message is the user's own (the agent never answered). */
export function endsWithUnansweredUser(messages: ReadonlyArray<TailMessage>): boolean {
  const last = messages[messages.length - 1];
  return last !== undefined && last.role === 'user' && last.kind === undefined;
}

/**
 * Returns `messages` with an "interrupted" system marker appended when the tail is an
 * unanswered user message; the same array otherwise. The marker carries a
 * `transient` classification so the bubble offers Retry.
 */
export function withInterruptedMarker<T extends TailMessage>(
  messages: T[],
  markerText: string,
): Array<T | (TailMessage & { errorClassification: 'transient' })> {
  if (!endsWithUnansweredUser(messages)) return messages;
  const last = messages[messages.length - 1];
  return [
    ...messages,
    { id: `interrupted-${last?.id ?? Date.now()}`, role: 'system', text: markerText, errorClassification: 'transient' },
  ];
}

/** Used when the UI language file cannot give the marker's text (not loaded yet, key missing). */
export const INTERRUPTED_FALLBACK_TEXT = 'The run was interrupted when the app closed. You can retry the last message.';
