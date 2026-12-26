import { describe, it, expect } from 'vitest';
import { Subject } from 'rxjs';
import { followTerminal } from './follow-terminal';

function harness() {
  const data$ = new Subject<string>();
  const written: string[] = [];
  let resolve!: (r: { reused: boolean; scrollback?: string }) => void;
  const following = followTerminal(
    { write: (c: string) => written.push(c) },
    data$,
    () => new Promise((r) => (resolve = r)),
  );
  return { data$, written, resolve: (r: { reused: boolean; scrollback?: string }) => resolve(r), following };
}

describe('followTerminal', () => {
  it('a reused shell shows its scrollback once, then what comes next', async () => {
    const h = harness();
    h.data$.next('two'); // already part of the scrollback
    h.resolve({ reused: true, scrollback: 'one two' });
    await h.following.started;
    h.data$.next('three');

    expect(h.written).toEqual(['one two', 'three']);
  });

  it('says it is replaying until xterm has parsed the old output, so its answers are dropped', async () => {
    let parsed!: () => void;
    const following = followTerminal(
      { write: (_c: string, done?: () => void) => { if (done) parsed = done; } },
      new Subject<string>(),
      () => Promise.resolve({ reused: true, scrollback: '\u001b[c' }),
    );
    await following.started;
    expect(following.replaying()).toBe(true);
    parsed();
    expect(following.replaying()).toBe(false);
  });

  it('a new shell loses nothing printed while it was starting', async () => {
    const h = harness();
    h.data$.next('prompt');
    h.resolve({ reused: false });
    await h.following.started;

    expect(h.written).toEqual(['prompt']);
  });
});
