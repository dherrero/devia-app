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
