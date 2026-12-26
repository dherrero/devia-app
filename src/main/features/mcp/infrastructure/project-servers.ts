import { createHash } from 'node:crypto';
import * as path from 'node:path';
import type { McpServerConfig } from '../../../../shared/domain/mcp';
import { loadOwnJson, writeFileAtomic } from '../../../shared/persistence/safe-file';
import { loadMcpServers } from './loader';

export interface ProjectServer {
  config: McpServerConfig;
  /** The user installed exactly this from Devia; otherwise it came with the repository. */
  trusted: boolean;
}

/** projectPath → server id → fingerprint of what Devia would execute. */
type Trust = Record<string, Record<string, string>>;

const TRUST_FILE = 'mcp-trusted.json';

/**
 * The servers of `<project>/.devia/mcp-servers.json`. That file travels with the
 * repository, so what it says is only executed when it matches what the user
 * installed, as recorded outside the project.
 */
export class ProjectMcpServers {
  constructor(private readonly deviaDir: () => string) {}

  list(projectPath: string): ProjectServer[] {
    const servers = loadMcpServers(path.join(projectPath, '.devia')) ?? [];
    const known = this.read()[path.resolve(projectPath)] ?? {};
    return servers.map((s) => {
      const config: McpServerConfig = { ...s, scope: 'project' };
      return { config, trusted: known[s.id] === fingerprint(config) };
    });
  }

  find(projectPath: string, id: string): ProjectServer | undefined {
    return this.list(projectPath).find((s) => s.config.id === id);
  }

  trust(projectPath: string, server: McpServerConfig): void {
    this.update(projectPath, (ids) => ({ ...ids, [server.id]: fingerprint(server) }));
  }

  forget(projectPath: string, id: string): void {
    this.update(projectPath, ({ [id]: _dropped, ...rest }) => rest);
  }

  private update(projectPath: string, change: (ids: Record<string, string>) => Record<string, string>): void {
    const trust = this.read();
    const key = path.resolve(projectPath);
    trust[key] = change(trust[key] ?? {});
    writeFileAtomic(this.file(), JSON.stringify({ version: 1, projects: trust }, null, 2));
  }

  private read(): Trust {
    const stored = loadOwnJson(this.file(), (value) => {
      const projects = (value as { projects?: unknown } | null)?.projects;
      return projects !== null && typeof projects === 'object' ? (projects as Trust) : null;
    });
    return stored ?? {};
  }

  private file(): string {
    return path.join(this.deviaDir(), TRUST_FILE);
  }
}

function fingerprint(s: McpServerConfig): string {
  const env = Object.entries(s.env ?? {}).sort(([x], [y]) => x.localeCompare(y));
  return createHash('sha256')
    .update(JSON.stringify([s.command, s.args, env, [...(s.allowedEnvKeys ?? [])].sort()]))
    .digest('hex');
}
