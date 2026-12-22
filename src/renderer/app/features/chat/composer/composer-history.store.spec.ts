import { describe, it, expect, beforeEach } from 'vitest';
import { ComposerHistoryStore } from './composer-history.store';

describe('ComposerHistoryStore (S-101)', () => {
  let store: ComposerHistoryStore;

  beforeEach(() => {
    try { localStorage.clear(); } catch { /* unavailable */ }
    store = new ComposerHistoryStore();
  });

  it('starts empty for an unknown project', () => {
    expect(store.entries('/ws/a')).toEqual([]);
  });

  it('add() keeps the order oldest → newest', () => {
    store.add('/ws/a', 'uno');
    store.add('/ws/a', 'dos');
    expect(store.entries('/ws/a')).toEqual(['uno', 'dos']);
  });

  it('keeps projects isolated', () => {
    store.add('/ws/a', 'uno');
    store.add('/ws/b', 'otro');
    expect(store.entries('/ws/a')).toEqual(['uno']);
    expect(store.entries('/ws/b')).toEqual(['otro']);
  });

  it('ignores blank text and consecutive duplicates', () => {
    store.add('/ws/a', 'uno');
    store.add('/ws/a', '   ');
    store.add('/ws/a', '');
    store.add('/ws/a', 'uno');
    store.add('/ws/a', 'dos');
    store.add('/ws/a', 'uno');
    expect(store.entries('/ws/a')).toEqual(['uno', 'dos', 'uno']);
  });

  it('caps each project at 100 entries, dropping the oldest', () => {
    for (let i = 0; i < 105; i++) store.add('/ws/a', `m${i}`);
    const list = store.entries('/ws/a');
    expect(list).toHaveLength(100);
    expect(list[0]).toBe('m5');
    expect(list.at(-1)).toBe('m104');
  });

  it('truncates a very long message', () => {
    store.add('/ws/a', 'x'.repeat(60_000));
    expect(store.entries('/ws/a')[0]).toHaveLength(50_000);
  });

  it('persists across instances (restart)', () => {
    store.add('/ws/a', 'uno');
    const again = new ComposerHistoryStore();
    expect(again.entries('/ws/a')).toEqual(['uno']);
  });

  it('survives corrupt storage', () => {
    localStorage.setItem('devia.composerHistory', '{not json');
    expect(new ComposerHistoryStore().entries('/ws/a')).toEqual([]);
    localStorage.setItem('devia.composerHistory', JSON.stringify({ '/ws/a': ['ok', 3, null] }));
    expect(new ComposerHistoryStore().entries('/ws/a')).toEqual(['ok']);
  });

  it('evicts the least recently used projects beyond the cap', () => {
    for (let i = 0; i < 25; i++) store.add(`/ws/${i}`, 'x');
    expect(store.entries('/ws/0')).toEqual([]);
    expect(store.entries('/ws/24')).toEqual(['x']);
  });

  it('keeps one stash slot per project, taken once', () => {
    store.stash('/ws/a', 'borrado');
    expect(store.takeStash('/ws/b')).toBeNull();
    expect(store.takeStash('/ws/a')).toBe('borrado');
    expect(store.takeStash('/ws/a')).toBeNull();
  });

  it('peekStash does not consume the slot', () => {
    store.stash('/ws/a', 'borrado');
    expect(store.hasStash('/ws/a')).toBe(true);
    store.takeStash('/ws/a');
    expect(store.hasStash('/ws/a')).toBe(false);
  });
});
