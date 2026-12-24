import { describe, expect, it, vi } from 'vitest';
import { PruneSessionsUseCase } from './prune-sessions.use-case';
import type { SessionRetentionStore, StoredSessionRef } from '../../../shared/ports';

const DAY = 86_400_000;
const NOW = 1_000 * DAY;

function build(ages: Record<string, number | null>, opts: {
  days?: number | null;
  protectedIds?: ReadonlySet<string> | null;
  inUse?: Set<string>;
  pause?: () => Promise<void>;
  deleteStored?: (ref: StoredSessionRef) => boolean;
} = {}) {
  const deleted: string[] = [];
  const store = {
    listStored: vi.fn(() => Object.keys(ages).map((sessionId) => ({ projectDir: 'p', sessionId }))),
    inspectStored: (ref: StoredSessionRef) => {
      const age = ages[ref.sessionId];
      return age === null || age === undefined ? null : { lastUsedAt: NOW - age * DAY };
    },
    deleteStored: (ref: StoredSessionRef) => {
      if (opts.deleteStored && !opts.deleteStored(ref)) return false;
      deleted.push(ref.sessionId);
      return true;
    },
  } satisfies SessionRetentionStore;
  const inUse = opts.inUse ?? new Set<string>();
  const useCase = new PruneSessionsUseCase({
    store,
    days: () => (opts.days === undefined ? 30 : opts.days),
    protectedIds: () => (opts.protectedIds === undefined ? new Set() : opts.protectedIds),
    isInUse: (id) => inUse.has(id),
    now: () => NOW,
    ...(opts.pause && { pause: opts.pause }),
  });
  return { useCase, store, deleted };
}

describe('PruneSessionsUseCase (S-104)', () => {
  it('deletes only the sessions strictly older than the limit', async () => {
    const { useCase, deleted } = build({ old: 31, edge: 30, recent: 29, unreadable: null });
    await expect(useCase.execute()).resolves.toEqual({ deleted: 1 });
    expect(deleted).toEqual(['old']);
  });

  it.each([{ days: null }, { protectedIds: null }])('touches nothing with %j', async (opts) => {
    const { useCase, store } = build({ old: 99 }, opts);
    await expect(useCase.execute()).resolves.toEqual({ deleted: 0 });
    expect(store.listStored).not.toHaveBeenCalled();
  });

  it('keeps protected and in-use sessions', async () => {
    const { useCase, deleted } = build(
      { active: 99, running: 99, old: 99 },
      { protectedIds: new Set(['active']), inUse: new Set(['running']) },
    );
    await useCase.execute();
    expect(deleted).toEqual(['old']);
  });

  it('keeps the sessions mounted in a saved split layout', async () => {
    const { useCase, deleted } = build({ pane: 99, old: 99 });
    await useCase.execute(new Set(['pane']));
    expect(deleted).toEqual(['old']);
  });

  it('keeps a session opened while the cleanup is under way', async () => {
    const inUse = new Set<string>();
    const { useCase, deleted } = build({ first: 99, second: 99 }, {
      inUse,
      pause: async () => { inUse.add('second'); },
    });
    await useCase.execute();
    expect(deleted).toEqual(['first']);
  });

  it('carries on when one session cannot be deleted', async () => {
    const { useCase, deleted } = build({ stuck: 99, broken: 99, old: 99 }, {
      deleteStored: (ref) => {
        if (ref.sessionId === 'broken') throw new Error('EACCES');
        return ref.sessionId !== 'stuck';
      },
    });
    await expect(useCase.execute()).resolves.toEqual({ deleted: 1 });
    expect(deleted).toEqual(['old']);
  });
});
