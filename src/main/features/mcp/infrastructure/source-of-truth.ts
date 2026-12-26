import type { McpServerConfig, McpServersFile } from '../../../../shared/domain/mcp';
import { readJsonObject, UnsafeFileError, writeFileAtomic } from '../../../shared/persistence/safe-file';
import { validateServerConfig } from '../domain/validate';

/**
 * Atomic write for the Devia source-of-truth file
 * `(devia|<project>/.devia)/mcp-servers.json` (#272).
 *
 * The runtime registry is the in-memory mirror of this file; writes
 * always go through it so the file shape stays consistent.
 */
export function writeRegistry(file: string, servers: ReadonlyArray<McpServerConfig>, root?: string): void {
  const body: McpServersFile = { servers: [...servers, ...unreadEntries(file, servers)] };
  // Owner-only: the file holds env values (tokens) (T-692).
  writeFileAtomic(file, JSON.stringify(body, null, 2) + '\n', { secret: true, ...(root !== undefined && { root }) });
}

/** Throws when the registry on disk cannot be rewritten without losing it. */
export function assertRegistryWritable(file: string): void {
  unreadEntries(file, []);
}

/** Entries on disk that failed validation: they never reached the registry, so keep them. */
function unreadEntries(file: string, written: ReadonlyArray<McpServerConfig>): McpServerConfig[] {
  const root = readJsonObject(file);
  if (root === null) return [];
  const list = root['servers'];
  if (!Array.isArray(list)) throw new UnsafeFileError(file, 'invalid');
  const ids = new Set(written.map((s) => s.id));
  return (list as McpServerConfig[]).filter((e) => validateServerConfig(e) === null && !ids.has(e?.id));
}
