import type { McpServerConfig, McpServerEditView, McpServerView } from '../../../../shared/domain/mcp';
import type { ProjectMcpServers, ProjectServer } from '../infrastructure/project-servers';

/**
 * In-memory MCP server registry (REV-AGENT-CORE-004).
 * Loaded once from `<deviaDir>/mcp-servers.json` at startup. Read-only;
 * re-scan replaces the catalog atomically.
 */
export class McpServerRegistry {
  private readonly servers: Map<string, McpServerConfig> = new Map();

  /** `projects` supplies the project-scope servers; this map only holds the global ones. */
  constructor(
    initial: readonly McpServerConfig[] = [],
    readonly projects?: ProjectMcpServers,
  ) {
    for (const s of initial) this.servers.set(s.id, s);
  }

  set(servers: readonly McpServerConfig[]): void {
    this.servers.clear();
    for (const s of servers) this.servers.set(s.id, s);
  }

  /** All enabled servers, optionally filtered by an allowlist of ids. */
  enabled(allowedIds?: readonly string[], projectPath?: string): McpServerConfig[] {
    const allowSet = allowedIds ? new Set(allowedIds) : null;
    const out: McpServerConfig[] = [];
    const inScope = new Map(this.servers);
    for (const { config, trusted } of this.inProject(projectPath)) {
      if (trusted) inScope.set(config.id, config);
    }
    for (const s of inScope.values()) {
      if (!s.enabled) continue;
      if (allowSet !== null && !allowSet.has(s.id)) continue;
      out.push(s);
    }
    return out;
  }

  /** Renderer-facing summary (env values redacted). */
  list(projectPath?: string): McpServerView[] {
    // A server the repository brought is shown, but as not enabled: it never runs.
    const project = this.inProject(projectPath)
      .map(({ config, trusted }) => (trusted ? config : { ...config, enabled: false }));
    return [...this.servers.values(), ...project].map(s => {
      const v: McpServerView = {
        id: s.id,
        name: s.name,
        command: s.command,
        args: s.args,
        enabled: s.enabled,
        agents: s.agents ?? ['claude'],
        scope: s.scope ?? 'global',
        source: s.source ?? 'manual',
        pinned: s.pinned ?? false,
        ...(s.description !== undefined && { description: s.description }),
      };
      if (s.allowedEnvKeys !== undefined) v.allowedEnvKeys = s.allowedEnvKeys;
      if (s.exposure !== undefined) v.exposure = s.exposure;
      return v;
    });
  }

  /** The one server the edit form opens, env values included; null when unknown. */
  editView(id: string, projectPath?: string): McpServerEditView | null {
    const s = this.get(id, projectPath);
    if (!s) return null;
    return {
      id: s.id,
      name: s.name,
      command: s.command,
      args: [...s.args],
      agents: s.agents ?? ['claude'],
      scope: s.scope ?? 'global',
      source: s.source ?? 'manual',
      enabled: s.enabled,
      ...(s.description !== undefined && { description: s.description }),
      ...(s.env !== undefined && { env: { ...s.env } }),
      ...(s.allowedEnvKeys !== undefined && { allowedEnvKeys: [...s.allowedEnvKeys] }),
      ...(s.exposure !== undefined && { exposure: s.exposure }),
    };
  }

  /** Returns the full McpServerConfig for an id, or null. Used by the
   *  install / remove use cases which need the agents[] + env. */
  get(id: string, projectPath?: string): McpServerConfig | null {
    return this.inProject(projectPath).find((s) => s.config.id === id)?.config
      ?? this.servers.get(id) ?? null;
  }

  private inProject(projectPath: string | undefined): ProjectServer[] {
    return projectPath ? (this.projects?.list(projectPath) ?? []) : [];
  }

  /** All global servers, regardless of `enabled` flag. */
  all(): McpServerConfig[] {
    return [...this.servers.values()];
  }

  /** Replace one entry (or append if missing). Returns true when the
   *  registry mutated (caller may want to persist + emit). */
  upsert(server: McpServerConfig): boolean {
    const previous = this.servers.get(server.id);
    this.servers.set(server.id, server);
    return JSON.stringify(previous) !== JSON.stringify(server);
  }

  /** Drop the entry by id. Returns true when present. */
  remove(id: string): boolean {
    return this.servers.delete(id);
  }

  size(): number { return this.servers.size; }
}
