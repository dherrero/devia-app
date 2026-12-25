/**
 * Filesystem loader for `<deviaDir>/mcp-servers.json` (REV-AGENT-CORE-004).
 *
 * A missing file is an empty catalog ([]). A file that cannot be read or parsed
 * returns null (keep the last good list; writes are refused). Entries that fail
 * validation are skipped with a warning and stay in the file.
 */
import * as path from 'node:path';
import type { McpServerConfig } from '../../../../shared/domain/mcp';
import { readJsonFile } from '../../../shared/persistence/safe-file';
import { validateServerConfig } from '../domain/validate';

export function loadMcpServers(deviaDir: string): McpServerConfig[] | null {
  const file = path.join(deviaDir, 'mcp-servers.json');
  const read = readJsonFile(file);
  if (read.state === 'missing') return [];
  if (read.state === 'unreadable' || read.state === 'invalid') {
    console.warn(`[mcp] cannot use ${file}:`, read.error.message);
    return null;
  }
  const parsed = read.value;
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray((parsed as { servers?: unknown }).servers)) {
    console.warn(`[mcp] ${file} is not an { servers: [...] } object — ignoring.`);
    return null;
  }
  const list = (parsed as { servers: unknown[] }).servers;
  const valid: McpServerConfig[] = [];
  for (const entry of list) {
    const sanitised = validateServerConfig(entry);
    if (sanitised !== null) {
      valid.push(sanitised);
    } else {
      console.warn(`[mcp] invalid server entry in ${file}:`, entry);
    }
  }
  return valid;
}
