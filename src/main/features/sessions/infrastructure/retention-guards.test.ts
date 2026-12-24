import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadRetentionDays, readProtectedSessionIds, rememberActiveSessions } from './retention-guards';

let dir: string;
const file = (name: string, content: string): string => {
  const full = path.join(dir, name);
  fs.writeFileSync(full, content);
  return full;
};

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-retention-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('loadRetentionDays', () => {
  it('uses the default when there is no config file or no key', () => {
    expect(loadRetentionDays(path.join(dir, 'missing.json'))).toBe(30);
    expect(loadRetentionDays(file('a.json', '{"agentId":"claude"}'))).toBe(30);
  });

  it('honours the stored setting', () => {
    expect(loadRetentionDays(file('a.json', '{"sessionRetention":{"enabled":true,"days":5}}'))).toBe(5);
    expect(loadRetentionDays(file('b.json', '{"sessionRetention":{"enabled":false,"days":5}}'))).toBeNull();
  });

  it('never deletes when the config cannot be read', () => {
    expect(loadRetentionDays(file('a.json', '{ broken'))).toBeNull();
    expect(loadRetentionDays(file('b.json', 'null'))).toBeNull();
    expect(loadRetentionDays(dir)).toBeNull();
  });
});

describe('readProtectedSessionIds', () => {
  it('is empty when there is no state file', () => {
    expect([...readProtectedSessionIds(path.join(dir, 'state.json'))!]).toEqual([]);
  });

  it('collects every active session, including projects whose folder is gone', () => {
    const state = file('state.json', JSON.stringify({
      projects: { a: { activeSessionId: 's1' }, 'gone/b': { activeSessionId: 's2' }, c: { activeSessionId: null }, d: null },
    }));
    expect([...readProtectedSessionIds(state)!]).toEqual(['s1', 's2']);
  });

  it.each(['{ broken', 'null', '{"projects":[]}', '{"projects":"x"}', '{}'])(
    'returns null when the active sessions are unknown: %s',
    (content) => {
      expect(readProtectedSessionIds(file('state.json', content))).toBeNull();
    },
  );
});

describe('rememberActiveSessions across launches', () => {
  const PANE = '99999999-9999-9999-9999-999999999999';
  const ledger = () => path.join(dir, 'ledger.json');
  const launch = (projects: unknown) =>
    rememberActiveSessions(file('state.json', JSON.stringify({ projects })), ledger());

  it('keeps protecting a project that dropped out of state.json', () => {
    launch({ a: { activeSessionId: 's1' }, b: { activeSessionId: 's2' } });
    expect([...launch({ a: { activeSessionId: 's3' } })!].sort()).toEqual(['s2', 's3']);
    expect([...launch({ a: { activeSessionId: null } })!].sort()).toEqual(['s2', 's3']);
  });

  it('does not remember split panes: the saved layouts speak for those', () => {
    expect([...launch({ [PANE]: { activeSessionId: 'p1' } })!]).toEqual(['p1']);
    expect([...launch({})!]).toEqual([]);
  });

  it('returns null when state.json or the ledger cannot be trusted', () => {
    expect(rememberActiveSessions(file('state.json', '{ broken'), ledger())).toBeNull();
    file('ledger.json', '{ broken');
    expect(launch({})).toBeNull();
    expect(fs.readFileSync(ledger(), 'utf8')).toBe('{ broken');
  });

  it('returns null when the ledger cannot be written', () => {
    const state = file('state.json', JSON.stringify({ projects: { a: { activeSessionId: 's1' } } }));
    expect(rememberActiveSessions(state, path.join(dir, 'no-such-folder', 'ledger.json'))).toBeNull();
  });
});
