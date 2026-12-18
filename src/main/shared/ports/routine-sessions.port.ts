import type { SessionRoutineOrigin } from '../../../shared/domain/session';

/**
 * What a routine run needs from the session store (S-86). Implemented in the
 * composition root over `SessionStore`; consumed by the routines runner so it
 * never imports the sessions feature.
 */
export interface RoutineSessions {
  newSessionId(): string;
  /**
   * Creates the (still empty) session file under the BASE project, tagged as a
   * routine session, so it is listed from the first moment. It never touches the
   * project's active session.
   */
  register(project: string, sessionId: string, routine: SessionRoutineOrigin): void;
}
