import { describe, expect, it } from 'vitest';
import { CARD_STOP_TIMEOUT_MS, DEFAULT_UI_TIMEOUT_MS } from './ui-rendezvous';

describe('card timeouts (S-102)', () => {
  it('the tool waits longer than the run does, so the agent is never told "no answer"', () => {
    expect(CARD_STOP_TIMEOUT_MS).toBe(5 * 60_000);
    expect(DEFAULT_UI_TIMEOUT_MS).toBeGreaterThanOrEqual(CARD_STOP_TIMEOUT_MS + 60_000);
  });
});
