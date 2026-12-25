import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FsSessionStore } from './fs-session-store';
import type { ConfigRepository } from '../../../shared/ports';
import type { DeviaConfig } from '../../../../shared/domain/config';
import type { PersistedSession } from '../../../../shared/domain/session';
import { parsePersistedSession } from '../../../../shared/domain/session';
import { aggregateSessionStats } from '../../../../shared/domain/session-stats';
import * as rendezvous from '../../../shared/ui-rendezvous';

// ── parsePersistedSession unit tests ─────────────────────────────────────────
describe('parsePersistedSession', () => {
  const valid = { id: 'abc', project: 'proj', createdAt: 0, updatedAt: 1, messages: [] };

  it('returns session for a valid object', () => {
    expect(parsePersistedSession(valid)).toEqual(valid);
  });

  it('returns null when id is missing', () => {
    expect(parsePersistedSession({ ...valid, id: '' })).toBeNull();
  });

  it('returns null when createdAt is not a number', () => {
    expect(parsePersistedSession({ ...valid, createdAt: 'nope' })).toBeNull();
  });

  it('returns null when messages is not an array', () => {
    expect(parsePersistedSession({ ...valid, messages: null })).toBeNull();
  });

  it('returns session when extra fields are present (forward-compatible)', () => {
    const withExtra = { ...valid, futureField: 42 };
    expect(parsePersistedSession(withExtra)).not.toBeNull();
  });

  it('returns null for null / non-object', () => {
    expect(parsePersistedSession(null)).toBeNull();
    expect(parsePersistedSession('string')).toBeNull();
    expect(parsePersistedSession([])).toBeNull();
  });
});

// ── Helpers ────────────────────────────────────────────────────────────────

function makeConfig(workspaceRoot: string, deviaDataDir: string): ConfigRepository {
  return {
    get: () => ({ workspaceRoot } as DeviaConfig),
    set: () => { throw new Error('not used'); },
    reload: () => { throw new Error('not used'); },
    hasWorkspace: () => true,
    configPath: () => path.join(deviaDataDir, 'devia-app.config.json'),
    deviaDir: () => deviaDataDir,
  };
}

function makeSession(id: string, project = 'my-project'): PersistedSession {
  return { id, project, messages: [], createdAt: 1000, updatedAt: 2000 };
}

let workspace: string;
let dataDir: string;
let store: FsSessionStore;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-sessions-ws-'));
  dataDir   = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-sessions-data-'));
  store     = new FsSessionStore(makeConfig(workspace, dataDir));
});

afterEach(() => {
  try { fs.rmSync(workspace, { recursive: true, force: true }); } catch { /* swallow */ }
  try { fs.rmSync(dataDir,   { recursive: true, force: true }); } catch { /* swallow */ }
});

// ── Round-trip with a valid path ───────────────────────────────────────────

describe('FsSessionStore — path validation', () => {
  it('saves and loads a session for a valid project path', () => {
    const session = makeSession(store.newSessionId());
    store.save('my-project', session);
    const loaded = store.load('my-project', session.id);
    expect(loaded?.id).toBe(session.id);
  });

  it('lists sessions for a valid project path', () => {
    const s1 = makeSession(store.newSessionId());
    const s2 = makeSession(store.newSessionId());
    store.save('proj', s1);
    store.save('proj', s2);
    const list = store.list('proj');
    expect(list.map(s => s.id)).toContain(s1.id);
    expect(list.map(s => s.id)).toContain(s2.id);
  });

  // ── Path traversal guards ──────────────────────────────────────────────

  it('returns null for projectDir on ".." traversal — save is a no-op', () => {
    const session = makeSession(store.newSessionId());
    // Should not throw; should silently refuse.
    store.save('../../outside', session);
    // No file should exist outside the data dir.
    const escaped = path.resolve(workspace, '../../outside');
    expect(fs.existsSync(escaped)).toBe(false);
  });

  it('returns [] on list() for ".." traversal', () => {
    const result = store.list('../../outside');
    expect(result).toEqual([]);
  });

  it('returns null on load() for ".." traversal', () => {
    const result = store.load('../../outside', store.newSessionId());
    expect(result).toBeNull();
  });

  it('ignores deleteOne() for ".." traversal', () => {
    // Should not throw.
    expect(() => store.deleteOne('../../outside', store.newSessionId())).not.toThrow();
  });

  it('refuses absolute paths as projectPath — save is a no-op', () => {
    const session = makeSession(store.newSessionId());
    const absPath = process.platform === 'win32' ? 'C:\\Windows' : '/etc';
    store.save(absPath, session);
    // Session file must not exist at the absolute path.
    expect(fs.existsSync(path.join(absPath, `session-${session.id}.json`))).toBe(false);
  });

  it('returns [] on list() for absolute projectPath', () => {
    const absPath = process.platform === 'win32' ? 'C:\\Windows' : '/etc';
    expect(store.list(absPath)).toEqual([]);
  });

  // UC-FIX-008: validation on read and write
  it('AC1: load() returns null and warns for a malformed session file', () => {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const id = store.newSessionId();
    // First save a valid session so the directory structure is created.
    const session = makeSession(id, 'proj');
    store.save('proj', session);
    // Overwrite the session file directly with garbage to simulate corruption.
    // projectsRoot() = deviaDir()/projects;
    // projectKey = abs.replace(/[/\\:]/g, '-').replace(/^-/, '') — the leading
    // dash strip matters on POSIX, where abs starts with '/'.
    const abs = path.resolve(workspace, 'proj');
    const projKey = abs.replace(/[/\\:]/g, '-').replace(/^-/, '');
    const projRoot = path.join(dataDir, 'projects', projKey);
    const corruptedFile = path.join(projRoot, `session-${id}.json`);
    fs.writeFileSync(corruptedFile, JSON.stringify({ extra: 'no required fields' }));

    const result = store.load('proj', id);
    expect(result).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('malformed'));
    warnSpy.mockRestore();
  });

  it('AC2: save() throws when given a session missing required fields', () => {
    const bad = { id: '', project: 'proj', createdAt: 0, updatedAt: 0, messages: [] } as unknown as PersistedSession;
    expect(() => store.save('proj', bad)).toThrow('Invalid PersistedSession');
  });

  it('AC3: valid session round-trips correctly', () => {
    const session = makeSession(store.newSessionId());
    store.save('proj', session);
    const loaded = store.load('proj', session.id);
    expect(loaded?.id).toBe(session.id);
  });
});

// ── collectAllStats (S-7 T-84) ──────────────────────────────────────────────

describe('FsSessionStore — collectAllStats', () => {
  it('collects stored rollups and derives missing ones across all projects', () => {
    // Project A: one session with a stored rollup.
    store.save('proj-a', {
      id: store.newSessionId(), project: 'proj-a', messages: [], createdAt: 1, updatedAt: 2,
      stats: { agentId: 'claude', model: 'claude-opus-4-8', costUsd: 0.5, turnCount: 1, compactions: [], updatedAt: 2 },
    });
    // Project B: one session with no rollup but a costed assistant turn → derived.
    store.save('proj-b', {
      id: store.newSessionId(), project: 'proj-b', createdAt: 1, updatedAt: 2,
      messages: [{ role: 'assistant', model: 'gpt-5', usage: { costUsd: 0.2, inputTokens: 100 } }],
    });

    const all = store.collectAllStats();
    expect(all).toHaveLength(2);
    const total = all.reduce((s, r) => s + r.costUsd, 0);
    expect(Math.round(total * 100) / 100).toBe(0.7);
  });

  it('returns an empty array when there are no projects', () => {
    expect(store.collectAllStats()).toEqual([]);
  });
});

// ── T-685: unreadable sessions are set aside, not silently lost ────────────

describe('FsSessionStore — quarantine of unreadable sessions (T-685)', () => {
  function sessionDir(project: string): string {
    const abs = path.resolve(workspace, project);
    return path.join(dataDir, 'projects', abs.replace(/[/\\:]/g, '-').replace(/^-/, ''));
  }
  function plant(project: string, name: string, body: string, ageMs: number): string {
    store.list(project); // creates the project dir
    const file = path.join(sessionDir(project), name);
    fs.writeFileSync(file, body);
    const t = new Date(Date.now() - ageMs);
    fs.utimesSync(file, t, t);
    return file;
  }

  it('moves truncated, empty and wrong-typed session files aside as .corrupt and keeps the good one', () => {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const good = makeSession(store.newSessionId(), 'proj');
    store.save('proj', good);
    const old = 60_000;
    const a = plant('proj', 'session-0001.json', '{"id": "x", "messages": [', old);
    const b = plant('proj', 'session-0002.json', '', old);
    const c = plant('proj', 'session-0003.json', JSON.stringify({ id: 'c', createdAt: 'ayer', messages: 'no' }), old);

    expect(store.list('proj').map((s) => s.id)).toEqual([good.id]);

    for (const f of [a, b, c]) {
      expect(fs.existsSync(f)).toBe(false);
      expect(fs.existsSync(`${f}.corrupt`)).toBe(true);
    }
    // Idempotent: the set-aside files are not listed (nor re-parsed) again.
    expect(store.list('proj').map((s) => s.id)).toEqual([good.id]);
    warn.mockRestore();
  });

  it('never touches a fresh file: it may still be mid-write', () => {
    const fresh = plant('proj', 'session-0009.json', '{"id": "x", "messages": [', 0);
    store.list('proj');
    expect(fs.existsSync(fresh)).toBe(true);
    expect(fs.existsSync(`${fresh}.corrupt`)).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32' || (process.getuid?.() ?? 1) === 0)(
  'FsSessionStore — quarantine never touches a file it could not read (review of T-685)',
  () => {
    it('leaves an unreadable (EACCES-like) session in place and lists it once it is readable again', () => {
      const id = store.newSessionId();
      store.save('proj', makeSession(id, 'proj'));
      const abs = path.resolve(workspace, 'proj');
      const dir = path.join(dataDir, 'projects', abs.replace(/[/\\:]/g, '-').replace(/^-/, ''));
      const file = path.join(dir, `session-${id}.json`);
      const old = new Date(Date.now() - 60_000);
      fs.utimesSync(file, old, old);

      fs.chmodSync(file, 0o000);
      try {
        expect(store.list('proj')).toEqual([]);
      } finally {
        fs.chmodSync(file, 0o644);
      }
      expect(fs.existsSync(file)).toBe(true);
      expect(fs.existsSync(`${file}.corrupt`)).toBe(false);
      expect(store.list('proj').map((s) => s.id)).toEqual([id]);
    });
  },
);

// ── S-104: retention ───────────────────────────────────────────────────────
describe('retention', () => {
  const ID_A = '11111111-1111-1111-1111-111111111111';
  const ID_B = '22222222-2222-2222-2222-222222222222';

  const stats = { agentId: 'claude', model: 'm', costUsd: 0.5, turnCount: 1, updatedAt: 1, compactions: [] };
  const fileOf = (id: string): string => {
    const [dirName] = fs.readdirSync(path.join(dataDir, 'projects'));
    return path.join(dataDir, 'projects', dirName!, `session-${id}.json`);
  };
  const age = (file: string, ms: number): void => fs.utimesSync(file, new Date(ms), new Date(ms));
  const total = () => aggregateSessionStats(store.collectAllStats());
  const archive = () => path.join(dataDir, 'session-stats-archive.json');

  it('lists the sessions of every project, skipping anything that is not a session file', () => {
    store.save('one', makeSession(ID_A, 'one'));
    store.save('two', makeSession(ID_B, 'two'));
    const root = path.join(dataDir, 'projects');
    const oneDir = path.dirname(fileOf(ID_A));
    fs.writeFileSync(path.join(oneDir, `session-${ID_B}.json.corrupt`), 'x');
    fs.writeFileSync(path.join(oneDir, 'session-notes.json'), '{}');
    fs.symlinkSync(fileOf(ID_A), path.join(oneDir, 'session-33333333-3333-3333-3333-333333333333.json'));
    fs.symlinkSync(workspace, path.join(root, 'linked-project'));
    fs.writeFileSync(path.join(workspace, `session-${ID_A}.json`), JSON.stringify(makeSession(ID_A)));

    expect(store.listStored().map((r) => r.sessionId).sort()).toEqual([ID_A, ID_B]);
  });

  it('dates a session by the newest of updatedAt and the file time', () => {
    store.save('one', { ...makeSession(ID_A), updatedAt: 5_000_000 });
    const ref = store.listStored()[0]!;
    age(fileOf(ID_A), 1_000_000);
    expect(store.inspectStored(ref)).toEqual({ lastUsedAt: 5_000_000 });
    age(fileOf(ID_A), 9_000_000);
    expect(store.inspectStored(ref)).toEqual({ lastUsedAt: 9_000_000 });
  });

  it('leaves an unreadable session where it is', () => {
    store.save('one', makeSession(ID_A));
    const ref = store.listStored()[0]!;
    fs.writeFileSync(fileOf(ID_A), '{ broken');
    age(fileOf(ID_A), 1_000);

    expect(store.inspectStored(ref)).toBeNull();
    expect(store.deleteStored(ref)).toBe(false);
    expect(fs.existsSync(fileOf(ID_A))).toBe(true);
  });

  it('deletes a session without lowering the cost total', () => {
    store.save('one', { ...makeSession(ID_A), stats });
    store.save('one', { ...makeSession(ID_B), stats: { ...stats, costUsd: 0.25 } });
    const before = total();
    const file = fileOf(ID_A);

    expect(store.deleteStored(store.listStored().find((r) => r.sessionId === ID_A)!)).toBe(true);

    expect(fs.existsSync(file)).toBe(false);
    expect(total()).toEqual(before);
    expect(total().grandTotalCostUsd).toBe(0.75);
  });

  it('leaves a session whose cost cannot be derived out of the total', () => {
    store.save('one', { ...makeSession(ID_A), stats });
    store.save('one', { ...makeSession(ID_B), messages: [null] });
    expect(total().grandTotalCostUsd).toBe(0.5);
  });

  it('does not count an archived cost twice while the session still exists', () => {
    store.save('one', { ...makeSession(ID_A), stats });
    fs.writeFileSync(archive(), JSON.stringify({ [ID_A]: stats }));
    expect(total().grandTotalCostUsd).toBe(0.5);
  });

  it.each(['{ broken', '[]'])('keeps the session when the cost archive is unreadable: %s', (content) => {
    store.save('one', { ...makeSession(ID_A), stats });
    fs.writeFileSync(archive(), content);

    expect(store.deleteStored(store.listStored()[0]!)).toBe(false);
    expect(fs.existsSync(fileOf(ID_A))).toBe(true);
    expect(fs.readFileSync(archive(), 'utf8')).toBe(content);
  });

  it('keeps the session when the cost archive cannot be written', () => {
    store.save('one', { ...makeSession(ID_A), stats });
    const spy = vi.spyOn(rendezvous, 'writeJsonAtomic').mockImplementation(() => { throw new Error('ENOSPC'); });

    expect(store.deleteStored(store.listStored()[0]!)).toBe(false);
    expect(fs.existsSync(fileOf(ID_A))).toBe(true);
    spy.mockRestore();
  });

  it('refuses a reference that points outside the sessions folder', () => {
    store.save('one', makeSession(ID_A));
    const outside = path.join(dataDir, `session-${ID_A}.json`);
    fs.writeFileSync(outside, JSON.stringify(makeSession(ID_A)));

    for (const projectDir of ['..', '.', '../projects', '']) {
      expect(store.deleteStored({ projectDir, sessionId: ID_A })).toBe(false);
    }
    expect(store.deleteStored({ projectDir: 'x', sessionId: '../../x' })).toBe(false);
    expect(fs.existsSync(outside)).toBe(true);
  });
});

describe('FsSessionStore — session ids (S-108 Z3-16)', () => {
  it.each(['x/../../../evil', '../evil', 'a\\b', ''])('refuses to write the id "%s"', (id) => {
    expect(() => store.save('my-project', makeSession(id))).toThrow();
    expect(fs.readdirSync(dataDir, { recursive: true }).filter((f) => String(f).includes('evil'))).toEqual([]);
  });

  it('accepts ids of other agents, not only UUIDs', () => {
    store.save('my-project', makeSession('ses_01HXYZ-abc.1'));
    expect(store.load('my-project', 'ses_01HXYZ-abc.1')?.id).toBe('ses_01HXYZ-abc.1');
  });
});
