import type { Observable, Subscription } from 'rxjs';

export interface FollowedTerminal {
  subscription: Subscription;
  /** Settles once the shell has answered; rejects if it could not start. */
  started: Promise<void>;
}

/**
 * Attach a fresh xterm to a project's shell. Output that arrives before `start`
 * answers is held: a reused shell already carries it in its scrollback.
 */
export function followTerminal(
  term: { write(chunk: string): void },
  data$: Observable<string>,
  start: () => Promise<{ reused: boolean; scrollback?: string }>,
): FollowedTerminal {
  let held: string[] | null = [];
  const subscription = data$.subscribe((chunk) => (held ? held.push(chunk) : term.write(chunk)));
  const release = (replay: string | null): void => {
    const chunks = replay === null ? held! : [replay];
    held = null;
    for (const chunk of chunks) term.write(chunk);
  };
  const started = start().then(
    (result) => release(result.reused ? (result.scrollback ?? '') : null),
    (err: unknown) => {
      release(null);
      throw err;
    },
  );
  return { subscription, started };
}
