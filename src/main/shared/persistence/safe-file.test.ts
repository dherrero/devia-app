import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readJsonFile, readJsonObject, UnsafeFileError, writeFileAtomic } from './safe-file';

let dir: string;
const at = (name: string): string => path.join(dir, name);
const modeOf = (file: string): number => fs.statSync(file).mode & 0o777;
const posix = process.platform !== 'win32';

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-file-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('readJsonFile', () => {
  it('tells a missing file from an unreadable, an invalid and a good one', () => {
    expect(readJsonFile(at('none.json')).state).toBe('missing');
    fs.mkdirSync(at('folder.json'));
    expect(readJsonFile(at('folder.json')).state).toBe('unreadable');
    fs.writeFileSync(at('bad.json'), '{ // comment\n "a": 1 }');
    expect(readJsonFile(at('bad.json')).state).toBe('invalid');
    fs.writeFileSync(at('ok.json'), '\uFEFF{"a":1}');
    expect(readJsonFile(at('ok.json'))).toEqual({ state: 'ok', value: { a: 1 } });
  });
});

describe('readJsonObject', () => {
  it('returns null for a missing or empty file, and the object otherwise', () => {
    expect(readJsonObject(at('none.json'))).toBeNull();
    fs.writeFileSync(at('empty.json'), '\n');
    expect(readJsonObject(at('empty.json'))).toBeNull();
    fs.writeFileSync(at('ok.json'), '{"a":1}');
    expect(readJsonObject(at('ok.json'))).toEqual({ a: 1 });
  });

  it.each(['{"a":', '[1,2]', '"text"'])('throws instead of treating %s as empty', (body) => {
    fs.writeFileSync(at('bad.json'), body);
    expect(() => readJsonObject(at('bad.json'))).toThrow(UnsafeFileError);
    expect(() => readJsonObject(at('bad.json'))).toThrow(at('bad.json'));
  });
});

describe('writeFileAtomic', () => {
  const leftovers = (): string[] => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));

  it('creates parent folders and leaves no temporary file', () => {
    writeFileAtomic(at('sub/new.json'), 'x');
    expect(fs.readFileSync(at('sub/new.json'), 'utf8')).toBe('x');
    expect(leftovers()).toEqual([]);
  });

  it.runIf(posix)('keeps the mode of an existing file', () => {
    fs.writeFileSync(at('a'), 'old', { mode: 0o600 });
    writeFileAtomic(at('a'), 'new');
    expect(modeOf(at('a'))).toBe(0o600);
  });

  it.runIf(posix)('makes a file holding secrets owner-only, new or existing', () => {
    writeFileAtomic(at('new'), 'x', { secret: true });
    expect(modeOf(at('new'))).toBe(0o600);
    fs.writeFileSync(at('old'), 'x');
    fs.chmodSync(at('old'), 0o644);
    writeFileAtomic(at('old'), 'y', { secret: true });
    expect(modeOf(at('old'))).toBe(0o600);
  });

  it.runIf(posix)('writes through a symlink, also a dangling one, and keeps the link', () => {
    fs.writeFileSync(at('real'), 'old');
    fs.symlinkSync(at('real'), at('link'));
    fs.symlinkSync('later', at('dangling'));
    writeFileAtomic(at('link'), 'new');
    writeFileAtomic(at('dangling'), 'made');
    expect(fs.lstatSync(at('link')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(at('real'), 'utf8')).toBe('new');
    expect(fs.readFileSync(at('later'), 'utf8')).toBe('made');
  });

  it('removes the temporary file when the rename fails', () => {
    fs.mkdirSync(at('target'));
    fs.writeFileSync(at('target/keep'), 'x');
    expect(() => writeFileAtomic(at('target'), 'data')).toThrow();
    expect(leftovers()).toEqual([]);
  });
});
