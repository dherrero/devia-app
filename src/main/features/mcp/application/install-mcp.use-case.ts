import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type {
  McpAgentId,
  McpInstallResult,
  McpScope,
  McpServerConfig,
  McpSource,
} from '../../../../shared/domain/mcp';
import { McpServerRegistry } from '../domain/registry';
import { validateServerConfig } from '../domain/validate';
import { targetsForServer } from '../domain/agent-targets';
import { McpSyncWriter, type SyncTargetInput } from '../infrastructure/mcp-sync-writer';
import { assertRegistryWritable, writeRegistry } from '../infrastructure/source-of-truth';
import { grantClaudeMcpAccess } from '../../../shared/claude-defaults';
import { isCodeModeAgent } from '../../code-mode/domain/code-mode-agents';
import type { SnapshotCapturer } from '../../../shared/ports';
import { auditMcpConfig, missingAcknowledgement, type AuditFinding } from '../../../../shared/domain/install-audit';
import type { AgentAuditLog } from '../../security/audit-log';
import { mainText } from '../../../shared/i18n/main-text';

/**
 * Add or update an MCP server in the Devia catalog and materialise
 * it into every selected agent's config file (#272).
 *
 *   1. Validate the requested config (sanitises command / env keys).
 *   2. Snapshot the affected target files (when wired).
 *   3. Upsert into the registry + persist the source-of-truth file.
 *   4. Sync to each agent file via the per-agent writer.
 */

export interface InstallMcpRequest {
  id: string;
  name: string;
  description?: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  allowedEnvKeys?: string[];
  agents: McpAgentId[];
  scope: McpScope;
  source: McpSource;
  /** Absolute project path — required when `scope === 'project'`. */
  projectPath?: string;
  /** Defaults to true. Honoured when present. */
  enabled?: boolean;
  /**
   * S-50: `'codemode'` puts the server behind the `devia-code-mode` gateway for the
   * agents that take it, so it is NOT written to their native config. Left out, a
   * re-install keeps whatever the server already had.
   */
  exposure?: McpServerConfig['exposure'];
  /** S-72: ids of the severe audit findings the user confirmed. Untrusted: checked against a fresh audit. */
  acknowledged?: string[];
}

export class InstallMcpUseCase {
  constructor(
    private readonly registry: McpServerRegistry,
    private readonly writer: McpSyncWriter,
    private readonly deviaDir: () => string,
    private readonly snapshot?: SnapshotCapturer,
    /** S-72: where the audit leaves its trail (ids only). */
    private readonly auditLog?: Pick<AgentAuditLog, 'append'>,
  ) {}

  /** S-72: what the audit finds in a candidate, without installing anything. */
  audit(req: InstallMcpRequest): { ok: boolean; findings: AuditFinding[]; error?: string } {
    const validated = this.validate(req);
    if (!validated) return { ok: false, findings: [], error: mainText('main.mcp.badConfig') };
    return { ok: true, findings: this.findingsFor(validated) };
  }

  private validate(req: InstallMcpRequest): McpServerConfig | null {
    return validateServerConfig({
      id: req.id, name: req.name, command: req.command, args: req.args,
      enabled: req.enabled !== false, agents: req.agents, scope: req.scope, source: req.source,
      createdAt: Date.now(), pinned: false,
      ...(req.env !== undefined && { env: req.env }),
      ...(req.allowedEnvKeys !== undefined && { allowedEnvKeys: req.allowedEnvKeys }),
    }, { newId: this.previousFor(req) === undefined });
  }

  /** The server this request would replace, in its own scope only. */
  private previousFor(req: InstallMcpRequest): McpServerConfig | undefined {
    if (req.scope !== 'project') return this.registry.all().find((s) => s.id === req.id && (s.scope ?? 'global') === 'global');
    return req.projectPath ? this.registry.projects?.find(req.projectPath, req.id)?.config : undefined;
  }

  private findingsFor(cfg: McpServerConfig): AuditFinding[] {
    return auditMcpConfig({
      command: cfg.command, args: cfg.args,
      ...(cfg.env !== undefined && { env: cfg.env }),
      ...(cfg.allowedEnvKeys !== undefined && { allowedEnvKeys: cfg.allowedEnvKeys }),
      source: cfg.source ?? 'manual',
      ...(cfg.agents !== undefined && { agents: cfg.agents }),
    });
  }

  private trail(tool: string, project: string): void {
    try {
      this.auditLog?.append({ ts: Date.now(), agentId: 'devia', project, tool });
    } catch { /* the audit trail never breaks an install */ }
  }

  /**
   * `opts.audited`: the caller re-applies a server that is ALREADY installed (an exposure
   * switch) and adds no new code. Never set from IPC input.
   */
  execute(req: InstallMcpRequest, opts: { audited?: boolean } = {}): McpInstallResult {
    // 1. Validate the incoming shape.
    const candidate: Partial<McpServerConfig> = {
      id: req.id,
      name: req.name,
      command: req.command,
      args: req.args,
      enabled: req.enabled !== false,
      agents: req.agents,
      scope: req.scope,
      source: req.source,
      createdAt: Date.now(),
      pinned: false,
      ...(req.description !== undefined && { description: req.description }),
      ...(req.env !== undefined && { env: req.env }),
      ...(req.allowedEnvKeys !== undefined && { allowedEnvKeys: req.allowedEnvKeys }),
      ...(req.exposure !== undefined && { exposure: req.exposure }),
    };
    const before = this.previousFor(req);
    const validated = validateServerConfig(candidate, { newId: before === undefined });
    if (!validated) {
      return { ok: false, affectedFiles: [], error: mainText('main.mcp.badConfig') };
    }
    if (req.scope === 'project' && !req.projectPath) {
      return { ok: false, affectedFiles: [], error: mainText('main.mcp.projectRequired') };
    }

    // S-72: audit BEFORE anything is snapshotted or written; fail closed.
    try {
      const findings = opts.audited === true ? [] : this.findingsFor(validated);
      const missing = missingAcknowledgement(findings, req.acknowledged);
      if (missing.length > 0) {
        this.trail('install-audit:blocked', validated.id);
        return {
          ok: false, blocked: true, findings, affectedFiles: [],
          error: mainText('main.mcp.unconfirmedFindings'),
        };
      }
      const severe = findings.filter((f) => f.level === 'severe');
      for (const f of severe) this.trail(`install-audit:mcp:${f.ruleId}`, validated.id);
      if (severe.length > 0) this.trail('install-audit:confirmed', validated.id);
    } catch {
      this.trail('install-audit:failed', validated.id);
      return { ok: false, blocked: true, affectedFiles: [], error: mainText('main.mcp.auditFailedNoInstall') };
    }

    // 2. Resolve per-agent targets + snapshot the files we'll touch.
    const ctx = { home: os.homedir(), ...(req.projectPath !== undefined && { project: req.projectPath }) };
    const targets = targetsForServer(validated.agents ?? ['claude'], req.scope, ctx);
    const affectedFiles = Array.from(new Set(
      targets.flatMap(({ target, agent }) => this.writer.pathsToTouch({
        agent,
        target,
        managed: [validated],
        parentEnv: process.env,
      })),
    ));

    let snapshotId: string | undefined;
    if (this.snapshot && affectedFiles.length > 0) {
      try {
        const snap = this.snapshot.execute({
          feature: 'mcp',
          reason: `mcp:install "${validated.id}" for ${(validated.agents ?? []).join('+')}`,
          paths: affectedFiles,
          ...(req.projectPath !== undefined && { projectPath: req.projectPath }),
        });
        snapshotId = snap.id;
      } catch (err) {
        console.warn('[mcp:install] snapshot skipped:', (err as Error).message);
      }
    }

    // 3. Upsert + persist the Devia source of truth. Project-scope
    //    entries live inside the project tree; global ones in
    //    ~/.devia-app/mcp-servers.json.
    const file = InstallMcpUseCase.resolveProjectFile(this.deviaDir(), req.projectPath, req.scope);
    assertRegistryWritable(file); // before touching the in-memory catalog

    const project = req.scope === 'project' ? req.projectPath : undefined;
    const previous = before;
    const merged: McpServerConfig = {
      ...validated,
      // Keep createdAt stable across re-installs.
      ...(previous?.createdAt !== undefined && { createdAt: previous.createdAt }),
      ...(previous?.pinned !== undefined && { pinned: previous.pinned }),
      // Editing a server must not silently move it back out of code mode.
      ...(validated.exposure === undefined && previous?.exposure !== undefined && { exposure: previous.exposure }),
    };
    // Project-scope state lives under the project so it travels with the repo;
    // only what the user installed is trusted to run or to reach an agent file.
    let inScope: McpServerConfig[];
    let trusted: McpServerConfig[];
    if (project !== undefined) {
      const projects = this.registry.projects;
      if (!projects) throw new Error('Project MCP servers are not wired');
      const others = projects.list(project).filter((s) => s.config.id !== merged.id);
      inScope = [...others.map((s) => s.config), merged];
      trusted = [...others.filter((s) => s.trusted).map((s) => s.config), merged];
      writeRegistry(file, inScope, project);
      projects.trust(project, merged);
    } else {
      this.registry.upsert(merged);
      inScope = this.registry.all();
      trusted = inScope;
      writeRegistry(file, inScope);
    }

    // 4. Synchronise each agent file.
    const syncedServers = trusted.filter((s) => s.enabled);
    // Group by agent so each target file is written once with every
    // server belonging to that agent.
    const byAgent = new Map<McpAgentId, McpServerConfig[]>();
    // S-50: a server behind the code-mode gateway must not ALSO be declared in the
    // agent's native file, or the agent would see it both ways and nothing would be
    // saved. The agent keeps an entry in the map (maybe empty) so the write below
    // still runs and removes what an earlier sync left there.
    const removedIdsByAgent = new Map<McpAgentId, string[]>();
    for (const s of syncedServers) {
      for (const agentId of s.agents ?? ['claude']) {
        const list = byAgent.get(agentId) ?? [];
        if (s.exposure === 'codemode' && isCodeModeAgent(agentId)) {
          removedIdsByAgent.set(agentId, [...(removedIdsByAgent.get(agentId) ?? []), s.id]);
        } else {
          list.push(s);
        }
        byAgent.set(agentId, list);
      }
    }
    // Editing a server can untick an agent. That agent keeps an entry (maybe empty)
    // so the write below still runs and removes what the server left in its file.
    const stillFor = new Set(validated.agents ?? ['claude']);
    for (const agentId of previous?.agents ?? []) {
      if (stillFor.has(agentId)) continue;
      if (!byAgent.has(agentId)) byAgent.set(agentId, []);
      removedIdsByAgent.set(agentId, [...(removedIdsByAgent.get(agentId) ?? []), validated.id]);
    }
    // A project file may hold entries of servers Devia does not trust: nothing is pruned
    // there, so what has to leave is named.
    if (project !== undefined) {
      for (const off of trusted.filter((t) => !t.enabled)) {
        for (const agentId of off.agents ?? ['claude']) {
          if (!byAgent.has(agentId)) byAgent.set(agentId, []);
          removedIdsByAgent.set(agentId, [...(removedIdsByAgent.get(agentId) ?? []), off.id]);
        }
      }
    }
    const failed: string[] = [];
    for (const [agent, servers] of byAgent.entries()) {
      const target = targetsForServer([agent], req.scope, ctx)[0]?.target;
      if (!target) continue;
      const input: SyncTargetInput = {
        agent,
        target,
        managed: servers,
        ...(removedIdsByAgent.has(agent) && { removedIds: removedIdsByAgent.get(agent) as string[] }),
        parentEnv: process.env,
        ...(project !== undefined && { prune: false }),
      };
      try {
        this.writer.write(input);
      } catch (err) {
        failed.push(`${agent}: ${(err as Error).message}`);
      }
    }

    // Persist the Claude tool permission so the headless `-p` runtime can use
    // the server without a prompt. Project-scope servers load from the project
    // `.mcp.json`, so they also need `enabledMcpjsonServers` trust; global-scope
    // servers are delivered via `--mcp-config` at run time and get their
    // permission written by the runner (RunInstructionUseCase).
    if (req.scope === 'project' && req.projectPath && (validated.agents ?? []).includes('claude')) {
      try {
        grantClaudeMcpAccess(req.projectPath, [validated.id], { trustProjectMcpjson: true });
      } catch (err) {
        console.warn('[mcp:install] could not persist Claude MCP permission:', (err as Error).message);
      }
    }

    return {
      ok: failed.length === 0,
      affectedFiles,
      ...(snapshotId !== undefined && { snapshotId }),
      ...(failed.length > 0 && { error: failed.join('; ') }),
    };
  }

  // Used by RemoveMcpUseCase to share the resolution logic.
  static resolveProjectFile(deviaDir: string, projectPath: string | undefined, scope: McpScope): string {
    if (scope === 'project' && projectPath) {
      return path.join(projectPath, '.devia', 'mcp-servers.json');
    }
    return path.join(deviaDir, 'mcp-servers.json');
  }
}

/** Exposed for the renderer too — the modal precomputes affected
 *  files for the confirm dialog. */
export function affectedFilesFor(req: InstallMcpRequest, writer: McpSyncWriter): string[] {
  const ctx = { home: os.homedir(), ...(req.projectPath !== undefined && { project: req.projectPath }) };
  const targets = targetsForServer(req.agents, req.scope, ctx);
  const dummy: McpServerConfig = {
    id: req.id,
    name: req.name,
    command: req.command,
    args: req.args,
    enabled: req.enabled !== false,
    agents: req.agents,
    scope: req.scope,
    source: req.source,
  };
  return Array.from(new Set(
    targets.flatMap(({ target, agent }) => writer.pathsToTouch({
      agent,
      target,
      managed: [dummy],
      parentEnv: process.env,
    })),
  ));
}

/** Defensive check the IPC handler uses before invoking the use
 *  case — keeps a 1-line guard out of the use-case body. */
export function ensureProjectExists(projectPath: string | undefined): boolean {
  if (!projectPath) return true;
  try { return fs.statSync(projectPath).isDirectory(); } catch { return false; }
}
