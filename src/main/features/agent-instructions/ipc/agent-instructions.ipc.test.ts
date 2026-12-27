import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { FeatureContext } from '../../../shared/feature';
import type { ConfigRepository } from '../../../shared/ports';
import { registerAgentInstructionsIpc } from './agent-instructions.ipc';

type Handler = (event: unknown, ...args: unknown[]) => unknown;

describe('agent instructions IPC', () => {
  let workspace: string;
  let hasGraph: ReturnType<typeof vi.fn<(projectAbs: string) => boolean>>;
  let handler: Handler;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-ws-'));
    fs.mkdirSync(path.join(workspace, 'app'));
    fs.writeFileSync(path.join(workspace, 'app', 'AGENTS.md'), 'a'.repeat(40_001));
    hasGraph = vi.fn<(projectAbs: string) => boolean>(() => true);
    const handlers = new Map<string, Handler>();
    const ctx = { ipc: { handle: (c: string, h: Handler) => handlers.set(c, h) } } as unknown as FeatureContext;
    const config = { get: () => ({ workspaceRoot: workspace }) } as unknown as ConfigRepository;
    registerAgentInstructionsIpc(ctx, { config, hasGraph });
    handler = handlers.get(IPC.agentInstructionsHealth)!;
  });

  afterEach(() => fs.rmSync(workspace, { recursive: true, force: true }));

  it('reports an oversized file of a project with a graph', () => {
    expect(handler({}, 'app')).toMatchObject({ file: 'AGENTS.md', chars: 40_001 });
    expect(hasGraph).toHaveBeenCalledWith(path.join(workspace, 'app'));
  });

  it('returns null without a graph', () => {
    hasGraph.mockReturnValue(false);
    expect(handler({}, 'app')).toBeNull();
  });

  it.each([[42], [''], ['../outside']])('rejects the project %j', (project) => {
    expect(() => handler({}, project)).toThrow();
    expect(hasGraph).not.toHaveBeenCalled();
  });
});
