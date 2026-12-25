import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnsafeFileError } from '../../../shared/persistence/safe-file';
import { validateServerConfig } from '../domain/validate';
import { loadMcpServers } from './loader';
import { writeRegistry } from './source-of-truth';

let dir: string;
const file = (): string => path.join(dir, 'mcp-servers.json');
const server = { id: 'ok', name: 'Ok', command: 'npx', args: [], enabled: true };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-reg-'));
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('MCP registry file', () => {
  it('a broken file is not read as an empty catalog, and is never overwritten', () => {
    fs.writeFileSync(file(), '{ "servers": [ ,');
    expect(loadMcpServers(dir)).toBeNull();
    expect(() => writeRegistry(file(), [server])).toThrow(UnsafeFileError);
    expect(fs.readFileSync(file(), 'utf8')).toBe('{ "servers": [ ,');
  });

  it('keeps the entries it could not validate', () => {
    const odd = { id: 'odd', name: 'Odd', command: 'a b;c', args: [] };
    fs.writeFileSync(file(), JSON.stringify({ servers: [server, odd] }));
    writeRegistry(file(), [server]);
    expect(JSON.parse(fs.readFileSync(file(), 'utf8')).servers).toEqual([server, odd]);
  });

  it.each(['a b', 'a.b', 'a]'])('keeps loading a server saved earlier as %j', (id) => {
    fs.writeFileSync(file(), JSON.stringify({ servers: [{ ...server, id }] }));
    expect(loadMcpServers(dir)!.map((s) => s.id)).toEqual([id]);
    expect(validateServerConfig({ ...server, id }, { newId: true })).toBeNull();
  });

  it('never accepts an id with control characters', () => {
    expect(validateServerConfig({ ...server, id: 'a\nb' })).toBeNull();
  });
});
