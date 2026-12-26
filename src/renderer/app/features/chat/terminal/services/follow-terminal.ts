import type { Observable, Subscription } from 'rxjs';

export interface FollowedTerminal {
  subscription: Subscription;
  /** Settles once the shell has answered; rejects if it could not start. */
  started: Promise<void>;
  /**
   * True while xterm parses old output. It answers any query in it (cursor position,
   * device attributes) through `onData`, and those answers must not reach the shell.
   */
  replaying(): boolean;
}

/**
 * Attach a fresh xterm to a project's shell. Output that arrives before `start`
 * answers is held: a reused shell already carries it in its scrollback.
 */
export function followTerminal(
  term: { write(chunk: string, done?: () => void): void },
  data$: Observable<string>,
  start: () => Promise<{ reused: boolean; scrollback?: string }>,
): FollowedTerminal {
  let held: string[] | null = [];
  const subscription = data$.subscribe((chunk) => (held ? held.push(chunk) : term.write(chunk)));
  let replaying = false;
  const release = (replay: string | null): void => {
    const chunks = held!;
    held = null;
    if (replay === null) {
      for (const chunk of chunks) term.write(chunk);
    } else if (replay) {
      replaying = true;
      term.write(replay, () => (replaying = false));
    }
  };
  const started = start().then(
    (result) => release(result.reused ? (result.scrollback ?? '') : null),
    (err: unknown) => {
      release(null);
      throw err;
    },
  );
  return { subscription, started, replaying: () => replaying };
}
