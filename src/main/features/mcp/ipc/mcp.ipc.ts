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
  ctx.ipc.handle('mcp:list', () => deps.registry.list());

  ctx.ipc.handle(
    IPC.mcpInstall,
    (_e, req: McpInstallIpcRequest) => {
      try {
        const result = deps.install.execute(req);
        // A refused install (blocked) is not logged: its args hold the very secret the audit found.
        if (!result.ok && !result.blocked) {
          console.error('[mcp:install] failed', {
            request: sanitizeMcpInstallRequest(req),
            result,
          });
        }
        ctx.send('mcp:list-changed', { servers: deps.registry.list() });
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
      return deps.install.audit(req as McpInstallIpcRequest);
    } catch {
      return { ok: false, findings: [], error: mainText('main.mcp.auditFailed') };
    }
  });

  ctx.ipc.handle(IPC.mcpRemove, (_e, id: string, projectPath?: string) => {
    const result = deps.remove.execute(id, projectPath);
    ctx.send('mcp:list-changed', { servers: deps.registry.list() });
    return result;
  });

  // S-50: switch a server between direct and code mode (re-syncs the agents' native files).
  ctx.ipc.handle(IPC.mcpSetExposure, (_e, id: string, exposure: 'direct' | 'codemode', projectPath?: string) => {
    if (typeof id !== 'string' || (exposure !== 'direct' && exposure !== 'codemode')) {
      return { ok: false, affectedFiles: [], error: 'Invalid request' };
    }
    const result = deps.setExposure.execute(id, exposure, projectPath);
    ctx.send('mcp:list-changed', { servers: deps.registry.list() });
    return result;
  });

  // T-562: one server with its env values, for the edit form.
  ctx.ipc.handle(IPC.mcpGet, (_e, id: string) => (typeof id === 'string' ? deps.registry.editView(id) : null));

  ctx.ipc.handle(IPC.mcpProbe, async (_e, id: string) => {
    const server = deps.registry.get(id);
    if (!server) {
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
