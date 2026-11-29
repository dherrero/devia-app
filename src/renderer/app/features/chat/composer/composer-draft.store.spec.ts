import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ComposerDraftStore, type ComposerDraftSnapshot } from './composer-draft.store';
import type { PendingAttachment } from '../chat-panel/models/pending-attachment.model';

function makeAttachment(id: string): PendingAttachment {
  return {
    id,
    name: `${id}.png`,
    mime: 'image/png',
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    previewUrl: `blob://fake/${id}`,
    kind: 'image',
    size: 3,
  };
}

function snap(draft: string, attachments: PendingAttachment[] = []): ComposerDraftSnapshot {
  return { draft, attachments };
}

describe('ComposerDraftStore (S-14)', () => {
  let store: ComposerDraftStore;
  let revokeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    try { localStorage.clear(); } catch { /* unavailable */ }
    store = new ComposerDraftStore();
    revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  afterEach(() => {
    revokeSpy.mockRestore();
  });

  it('returns null for an unknown key', () => {
    expect(store.snapshot('/ws/a')).toBeNull();
  });

  it('save() + snapshot() round-trips a draft', () => {
    store.save('/ws/a', snap('hola mundo'));
    expect(store.snapshot('/ws/a')).toEqual({ draft: 'hola mundo', attachments: [] });
  });

  it('save() overwrites the previous snapshot for the same key', () => {
    store.save('/ws/a', snap('first'));
    store.save('/ws/a', snap('second'));
    expect(store.snapshot('/ws/a')?.draft).toBe('second');
  });

  it('keys are isolated: each pane keeps its own draft', () => {
    store.save('/ws/base-project', snap('primary pane draft'));
    store.save('session-uuid-1', snap('split pane draft'));
    expect(store.snapshot('/ws/base-project')?.draft).toBe('primary pane draft');
    expect(store.snapshot('session-uuid-1')?.draft).toBe('split pane draft');
  });

  it('save() with an empty key is a no-op', () => {
    store.save('', snap('lost'));
    expect(store.snapshot('')).toBeNull();
  });

  it('save() of an empty snapshot deletes the entry (no blank drafts)', () => {
    store.save('/ws/a', snap('typed'));
    store.save('/ws/a', snap(''));
    expect(store.snapshot('/ws/a')).toBeNull();
  });

  it('save() of an empty draft WITH attachments keeps the entry', () => {
    store.save('/ws/a', snap('', [makeAttachment('one')]));
    expect(store.snapshot('/ws/a')?.attachments.length).toBe(1);
  });

  it('clear() drops the entry without revoking preview URLs', () => {
    store.save('/ws/a', snap('text', [makeAttachment('one')]));
    store.clear('/ws/a');
    expect(store.snapshot('/ws/a')).toBeNull();
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it('purge() drops the entry and revokes every preview URL', () => {
    store.save('s-1', snap('text', [makeAttachment('one'), makeAttachment('two')]));
    store.purge('s-1');
    expect(store.snapshot('s-1')).toBeNull();
    expect(revokeSpy).toHaveBeenCalledTimes(2);
    expect(revokeSpy).toHaveBeenCalledWith('blob://fake/one');
    expect(revokeSpy).toHaveBeenCalledWith('blob://fake/two');
  });

  it('purge() of an unknown key is a no-op', () => {
    store.purge('missing');
    expect(revokeSpy).not.toHaveBeenCalled();
  });

  it('purge() only touches the purged key', () => {
    store.save('s-1', snap('a', [makeAttachment('one')]));
    store.save('s-2', snap('b', [makeAttachment('two')]));
    store.purge('s-1');
    expect(store.snapshot('s-2')?.draft).toBe('b');
    expect(revokeSpy).toHaveBeenCalledTimes(1);
  });

  // ── T-162: tombstone — a late destroy-save cannot resurrect a purged key ──

  it('save() after purge() is ignored (the closed pane destroy-save races the purge)', () => {
    store.save('s-1', snap('typed'));
    store.purge('s-1');
    store.save('s-1', snap('late destroy-save'));
    expect(store.snapshot('s-1')).toBeNull();
  });

  it('snapshot() reopens a purged key — a remounted composer saves normally again', () => {
    store.purge('s-1');
    expect(store.snapshot('s-1')).toBeNull(); // the remount read reopens
    store.save('s-1', snap('fresh draft'));
    expect(store.snapshot('s-1')?.draft).toBe('fresh draft');
  });

  it('clear() does NOT tombstone — the send path keeps saving afterwards', () => {
    store.save('s-1', snap('msg'));
    store.clear('s-1');
    store.save('s-1', snap('', [makeAttachment('kept')]));
    expect(store.snapshot('s-1')?.attachments.length).toBe(1);
  });
});

describe('ComposerDraftStore persistence (T-673)', () => {
  const KEY = 'devia.composerDrafts';

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it('writes the draft text to storage after the debounce and restores it in a new run', () => {
    const first = new ComposerDraftStore();
    first.save('/ws/a', snap('borrador largo'));
    expect(localStorage.getItem(KEY)).toBeNull(); // debounced
    vi.advanceTimersByTime(500);
    expect(JSON.parse(localStorage.getItem(KEY) as string)).toEqual({ '/ws/a': 'borrador largo' });

    const afterRestart = new ComposerDraftStore();
    expect(afterRestart.snapshot('/ws/a')).toEqual({ draft: 'borrador largo', attachments: [] });
    expect(afterRestart.snapshot('/ws/b')).toBeNull();
  });

  it('coalesces fast typing into one write with the latest text', () => {
    const store = new ComposerDraftStore();
    const spy = vi.spyOn(Storage.prototype, 'setItem');
    store.save('/ws/a', snap('h'));
    store.save('/ws/a', snap('ho'));
    store.save('/ws/a', snap('hol'));
    vi.advanceTimersByTime(500);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(KEY) as string)['/ws/a']).toBe('hol');
    spy.mockRestore();
  });

  it('forgets the persisted draft when it is sent (empty save), cleared or purged', () => {
    const store = new ComposerDraftStore();
    store.save('/ws/a', snap('uno'));
    store.save('/ws/b', snap('dos'));
    store.save('/ws/c', snap('tres'));
    vi.advanceTimersByTime(500);
    store.save('/ws/a', snap(''));
    store.clear('/ws/b');
    store.purge('/ws/c');
    vi.advanceTimersByTime(500);
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(new ComposerDraftStore().snapshot('/ws/a')).toBeNull();
  });

  it('keeps attachments memory-only: a restored draft has none', () => {
    const store = new ComposerDraftStore();
    store.save('/ws/a', snap('con adjunto', [makeAttachment('x')]));
    vi.advanceTimersByTime(500);
    expect(new ComposerDraftStore().snapshot('/ws/a')?.attachments).toEqual([]);
  });

  it('survives a corrupt storage entry', () => {
    localStorage.setItem(KEY, '{no es json');
    expect(new ComposerDraftStore().snapshot('/ws/a')).toBeNull();
    localStorage.setItem(KEY, JSON.stringify({ '/ws/a': 42, '/ws/b': 'ok' }));
    const store = new ComposerDraftStore();
    expect(store.snapshot('/ws/a')).toBeNull();
    expect(store.snapshot('/ws/b')?.draft).toBe('ok');
  });

  it('caps the stored drafts and their size', () => {
    const store = new ComposerDraftStore();
    for (let i = 0; i < 60; i++) store.save(`/ws/${i}`, snap(`d${i}`));
    store.save('/ws/big', snap('x'.repeat(80_000)));
    vi.advanceTimersByTime(500);
    const stored = JSON.parse(localStorage.getItem(KEY) as string) as Record<string, string>;
    expect(Object.keys(stored).length).toBeLessThanOrEqual(50);
    expect(stored['/ws/0']).toBeUndefined();
    expect(stored['/ws/big']?.length).toBe(50_000);
  });
});
