import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { writeRegistry } from './source-of-truth';
import type { McpServerConfig } from '../../../../shared/domain/mcp';

describe.skipIf(process.platform === 'win32')('writeRegistry file mode (T-692)', () => {
  const server = { id: 's', name: 's', command: 'x', args: [], env: { API_TOKEN: 'secret' } } as unknown as McpServerConfig;

  it('creates mcp-servers.json owner-only', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-mcp-'));
    try {
      const file = path.join(dir, 'sub', 'mcp-servers.json');
      writeRegistry(file, [server]);
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.readFileSync(file, 'utf8')).toContain('secret');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('tightens an existing world-readable file on rewrite', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-mcp-'));
    try {
      const file = path.join(dir, 'mcp-servers.json');
      fs.writeFileSync(file, '{"servers":[]}');
      fs.chmodSync(file, 0o644);
      writeRegistry(file, [server]);
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
