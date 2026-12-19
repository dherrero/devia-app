import { describe, expect, it } from 'vitest';
import { ListSessionsUseCase } from './list-sessions.use-case';
import type { ProjectRegistry, SessionStore } from '../../../shared/ports';

function useCase(messages: unknown[]): ListSessionsUseCase {
  const sessions = {
    list: () => [{ id: 's1', createdAt: 1, updatedAt: 2, messages }],
  } as unknown as SessionStore;
  const registry = { find: () => ({ activeSessionId: 's1' }) } as unknown as ProjectRegistry;
  return new ListSessionsUseCase({ registry, sessions });
}

describe('ListSessionsUseCase message count (T-676)', () => {
  it('does not count system markers: a session holding only "session reset" has 0 messages', () => {
    const [meta] = useCase([{ role: 'system', text: 'Sesión reiniciada' }]).execute('/p');
    expect(meta?.messageCount).toBe(0);
    expect(meta?.preview).toBe('(sin mensajes)');
  });

  it('counts user and assistant messages', () => {
    const [meta] = useCase([
      { role: 'system', text: 'reset' },
      { role: 'user', text: 'hola' },
      { role: 'assistant', text: 'qué tal' },
    ]).execute('/p');
    expect(meta?.messageCount).toBe(2);
    expect(meta?.preview).toBe('hola');
  });

  it('tolerates a session whose messages are not an array', () => {
    const [meta] = useCase('no soy un array' as unknown as unknown[]).execute('/p');
    expect(meta?.messageCount).toBe(0);
  });
});

describe('ListSessionsUseCase routine sessions (S-86)', () => {
  it('exposes the routine marker and never marks it active when the registry points elsewhere', () => {
    const sessions = {
      list: () => [
        { id: 'mine', createdAt: 1, updatedAt: 5, messages: [{ role: 'user', text: 'hi' }] },
        {
          id: 'r-1', createdAt: 2, updatedAt: 6, messages: [],
          routine: { id: 'routine-1', name: 'Nightly', runId: 'run-9' },
        },
      ],
    } as unknown as SessionStore;
    const registry = { find: () => ({ activeSessionId: 'mine' }) } as unknown as ProjectRegistry;
    const list = new ListSessionsUseCase({ registry, sessions }).execute('/p');
    const routineMeta = list.find((m) => m.id === 'r-1');
    expect(routineMeta?.routine).toEqual({ id: 'routine-1', name: 'Nightly' });
    expect(routineMeta?.isActive).toBe(false);
    expect(list.find((m) => m.id === 'mine')?.routine).toBeUndefined();
    expect(list.find((m) => m.id === 'mine')?.isActive).toBe(true);
  });
});

