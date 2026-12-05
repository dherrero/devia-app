import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { PENDING_CAPS } from '../../../../shared/domain/memory-approval';
import { PendingStore } from './pending-store';

describe('PendingStore', () => {
  let dir: string;
  let store: PendingStore;
  const input = (over: Record<string, unknown> = {}) => ({ scope: 'project' as const, type: 'decision' as const, title: 'T', content: 'C', ...over });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pending-'));
    store = new PendingStore(() => dir);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('adds and lists a proposal with an id and a timestamp', () => {
    const r = store.add('project', '/p', input());
    expect(r.ok && r.proposal.id).toBe('prop-1');
    expect(store.list('project', '/p')).toHaveLength(1);
    expect(store.get('project', '/p', 'prop-1')?.title).toBe('T');
  });

  it('keeps project and personal scopes and different projects apart', () => {
    store.add('project', '/p', input());
    store.add('personal', undefined, input({ scope: 'personal', title: 'G' }));
    expect(store.list('project', '/other')).toEqual([]);
    expect(store.list('personal', undefined).map((p) => p.title)).toEqual(['G']);
  });

  it('does not duplicate an identical title and content', () => {
    store.add('project', '/p', input());
    const again = store.add('project', '/p', input());
    expect(again.ok && again.duplicate).toBe(true);
    expect(store.list('project', '/p')).toHaveLength(1);
  });

  it('refuses invalid input and a full queue', () => {
    expect(store.add('project', '/p', input({ title: '' }))).toEqual({ ok: false, reason: 'invalid' });
    expect(store.add('project', '/p', input({ content: 'x'.repeat(PENDING_CAPS.maxContent + 1) }))).toEqual({ ok: false, reason: 'invalid' });
    for (let i = 0; i < PENDING_CAPS.maxPerScope; i++) store.add('project', '/p', input({ title: `t${i}` }));
    expect(store.add('project', '/p', input({ title: 'one more' }))).toEqual({ ok: false, reason: 'full' });
  });

  it('ids keep growing after a removal', () => {
    store.add('project', '/p', input({ title: 'a' }));
    store.add('project', '/p', input({ title: 'b' }));
    store.remove('project', '/p', ['prop-1']);
    const c = store.add('project', '/p', input({ title: 'c' }));
    expect(c.ok && c.proposal.id).toBe('prop-3');
  });

  it('remove returns what it removed and ignores unknown ids', () => {
    store.add('project', '/p', input());
    expect(store.remove('project', '/p', ['prop-9', 'prop-1']).map((p) => p.id)).toEqual(['prop-1']);
    expect(store.list('project', '/p')).toEqual([]);
  });

  it('another instance (another process) sees what one writes, and the other way round', () => {
    const other = new PendingStore(() => dir);
    store.add('project', '/p', input({ title: 'from-a' }));
    other.add('project', '/p', input({ title: 'from-b' }));
    expect(store.list('project', '/p').map((p) => p.title)).toEqual(['from-a', 'from-b']);
    other.remove('project', '/p', ['prop-1']);
    expect(store.list('project', '/p').map((p) => p.title)).toEqual(['from-b']);
  });

  it('a corrupt file reads as empty, is set aside, and add still works', () => {
    store.add('project', '/p', input());
    const file = fs.readdirSync(path.join(dir, 'projects')).map((k) => path.join(dir, 'projects', k, 'memory-pending.json'))[0] as string;
    fs.writeFileSync(file, '{not json');
    expect(store.list('project', '/p')).toEqual([]);
    expect(store.add('project', '/p', input({ title: 'after' })).ok).toBe(true);
    expect(fs.existsSync(`${file}.corrupt`)).toBe(true);
  });

  it('never writes the pending file next to anything but the store of its scope', () => {
    store.add('personal', undefined, input({ scope: 'personal' }));
    expect(fs.existsSync(path.join(dir, 'memory-pending-global.json'))).toBe(true);
  });

  it('a stale lock left by a dead process does not block a write', () => {
    store.add('project', '/p', input());
    const file = store.fileFor('project', '/p');
    fs.mkdirSync(`${file}.lock`);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(`${file}.lock`, old, old);
    expect(store.add('project', '/p', input({ title: 'later' })).ok).toBe(true);
    expect(fs.existsSync(`${file}.lock`)).toBe(false);
  });

  it('releases the lock after every write', () => {
    store.add('project', '/p', input());
    store.remove('project', '/p', ['prop-1']);
    expect(fs.existsSync(`${store.fileFor('project', '/p')}.lock`)).toBe(false);
  });

  it('a lock stamped in the future is also stale, so it never makes every write wait', () => {
    store.add('project', '/p', input());
    const file = store.fileFor('project', '/p');
    fs.mkdirSync(`${file}.lock`);
    const future = new Date(Date.now() + 3_600_000);
    fs.utimesSync(`${file}.lock`, future, future);
    const t = Date.now();
    expect(store.add('project', '/p', input({ title: 'later' })).ok).toBe(true);
    expect(Date.now() - t).toBeLessThan(500);
  });

  it('an unreadable file is not an empty queue: add refuses instead of restarting the ids', () => {
    store.add('project', '/p', input());
    const file = store.fileFor('project', '/p');
    fs.rmSync(file);
    fs.mkdirSync(file); // reading a directory fails with EISDIR, not ENOENT
    expect(store.add('project', '/p', input({ title: 'x' }))).toEqual({ ok: false, reason: 'unavailable' });
    expect(store.list('project', '/p')).toEqual([]);
    expect(store.remove('project', '/p', ['prop-1'])).toEqual([]);
  });

  it('ignores an absurd nextId on disk and keeps ids unique', () => {
    store.add('project', '/p', input());
    const file = store.fileFor('project', '/p');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8')) as { nextId: unknown };
    doc.nextId = 5.5;
    fs.writeFileSync(file, JSON.stringify(doc));
    const r = store.add('project', '/p', input({ title: 'b' }));
    expect(r.ok && r.proposal.id).toBe('prop-2');
  });
});
