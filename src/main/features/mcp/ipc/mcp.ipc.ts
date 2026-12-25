import type { FeatureContext } from '../../../shared/feature';
import { IPC } from '../../../../shared/contracts/ipc-channels';
import type {
  McpAgentId,
  McpScope,
  McpSource,
} from '../../../../shared/domain/mcp';
import type { McpServerRegistry } from '../domain/registry';
import type { InstallMcpUseCase } from '../application/install-mcp.use-case';
import type { RemoveMcpUseCase } from '../application/remove-mcp.use-case';
import type { ProbeMcpUseCase } from '../application/probe-mcp.use-case';
import type { SetMcpExposureUseCase } from '../application/set-mcp-exposure.use-case';
import { mainText } from '../../../shared/i18n/main-text';

/**
 * IPC adapter for MCP management (#272/273/274).
 */
export interface McpIpcDeps {
  registry: McpServerRegistry;
  install: InstallMcpUseCase;
  remove: RemoveMcpUseCase;
  probe: ProbeMcpUseCase;
  setExposure: SetMcpExposureUseCase;
  /** Absolute path of a project the renderer names relative to the workspace. */
  resolveProject: (projectPath: string) => string;
}

interface McpInstallIpcRequest {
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
  projectPath?: string;
  enabled?: boolean;
  acknowledged?: string[];
}

export function registerMcpManagementIpc(ctx: FeatureContext, deps: McpIpcDeps): void {
  // Existing channels — kept here so all MCP IPC lives in one place.
  const resolve = (projectPath: unknown): string | undefined =>
    typeof projectPath === 'string' && projectPath !== '' ? deps.resolveProject(projectPath) : undefined;
  const inProject = <T extends { projectPath?: string }>(req: T): T => {
    const abs = resolve(req.projectPath);
    return abs === undefined ? req : { ...req, projectPath: abs };
  };
  // The list depends on the project shown, so a change only says "read it again".
  const changed = (): void => ctx.send('mcp:list-changed', { servers: deps.registry.list() });

  ctx.ipc.handle('mcp:list', (_e, projectPath?: string) => deps.registry.list(resolve(projectPath)));

  ctx.ipc.handle(
    IPC.mcpInstall,
    (_e, req: McpInstallIpcRequest) => {
      try {
        const result = deps.install.execute(inProject(req));
        // A refused install (blocked) is not logged: its args hold the very secret the audit found.
        if (!result.ok && !result.blocked) {
          console.error('[mcp:install] failed', {
            request: sanitizeMcpInstallRequest(req),
            result,
          });
        }
        changed();
        return result;
      } catch (err) {
        console.error('[mcp:install] threw', {
          request: sanitizeMcpInstallRequest(req),
          error: err,
        });
        throw err;
      }
    },
  );

  // S-72: what the audit finds in a candidate, before the user installs it.
  ctx.ipc.handle(IPC.mcpAudit, (_e, req: unknown) => {
    if (req === null || typeof req !== 'object') return { ok: false, findings: [], error: 'Invalid request' };
    try {
      return deps.install.audit(inProject(req as McpInstallIpcRequest));
    } catch {
      return { ok: false, findings: [], error: mainText('main.mcp.auditFailed') };
    }
  });

  ctx.ipc.handle(IPC.mcpRemove, (_e, id: string, projectPath?: string) => {
    const result = deps.remove.execute(id, resolve(projectPath));
    changed();
    return result;
  });

  // S-50: switch a server between direct and code mode (re-syncs the agents' native files).
  ctx.ipc.handle(IPC.mcpSetExposure, (_e, id: string, exposure: 'direct' | 'codemode', projectPath?: string) => {
    if (typeof id !== 'string' || (exposure !== 'direct' && exposure !== 'codemode')) {
      return { ok: false, affectedFiles: [], error: 'Invalid request' };
    }
    const result = deps.setExposure.execute(id, exposure, resolve(projectPath));
    changed();
    return result;
  });

  // T-562: one server with its env values, for the edit form.
  ctx.ipc.handle(IPC.mcpGet, (_e, id: string, projectPath?: string) =>
    (typeof id === 'string' ? deps.registry.editView(id, resolve(projectPath)) : null));

  ctx.ipc.handle(IPC.mcpProbe, async (_e, id: string, projectPath?: string) => {
    const project = resolve(projectPath);
    const server = deps.registry.get(id, project);
    // Probing runs the command: never one the repository brought and the user has not installed.
    if (!server || (server.scope === 'project' && deps.registry.projects?.find(project ?? '', id)?.trusted !== true)) {
      return { ok: false, error: `Servidor "${id}" no encontrado` };
    }
    return deps.probe.execute(server);
  });

  // sync (re-apply the whole catalog to every agent's native file) stays a
  // no-op stub: install/remove already re-write each agent file on mutation,
  // and out-of-process edits to mcp-servers.json are now picked up live by
  // McpConfigWatcher (#274). Returning ok keeps the renderer's "Resync todo"
  // button non-fatal.
  ctx.ipc.handle(IPC.mcpSync, () => ({ ok: true, affectedFiles: [] }));
}

function sanitizeMcpInstallRequest(
  req: McpInstallIpcRequest,
): Omit<McpInstallIpcRequest, 'env'> & { envKeys?: string[] } {
  const { env, ...rest } = req;
  return {
    ...rest,
    ...(env !== undefined && { envKeys: Object.keys(env) }),
  };
}
