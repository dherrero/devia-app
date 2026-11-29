import { describe, expect, it } from 'vitest';
import { endsWithUnansweredUser, withInterruptedMarker } from './interrupted-run';

const user = (id: string) => ({ id, role: 'user', text: 'Planifica en 2 pasos' });

describe('withInterruptedMarker (T-680)', () => {
  it('marks a session that ends with a user message and no reply as interrupted', () => {
    const out = withInterruptedMarker([user('u1')], 'Interrumpido');
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({ role: 'system', text: 'Interrumpido', errorClassification: 'transient', id: 'interrupted-u1' });
  });

  it('leaves a session that was answered alone', () => {
    const msgs = [user('u1'), { id: 'a1', role: 'assistant', text: 'hola' }];
    expect(withInterruptedMarker(msgs, 'x')).toBe(msgs);
  });

  it('leaves an error-terminated session alone (its error card already explains it)', () => {
    const msgs = [user('u1'), { id: 'e1', role: 'system', text: 'error' }];
    expect(withInterruptedMarker(msgs, 'x')).toBe(msgs);
  });

  it('is idempotent: once the marker is persisted the tail is no longer a user message', () => {
    const once = withInterruptedMarker([user('u1')], 'x');
    expect(withInterruptedMarker(once, 'x')).toBe(once);
  });

  it('ignores empty sessions and special-kind tails', () => {
    expect(endsWithUnansweredUser([])).toBe(false);
    expect(endsWithUnansweredUser([{ role: 'user', kind: 'handoff' }])).toBe(false);
  });
});
