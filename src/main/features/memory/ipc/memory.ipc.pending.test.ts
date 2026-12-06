import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { IPC } from '../../../../shared/contracts/ipc-channels';
import type { FeatureContext } from '../../../shared/feature';
import { MemoryApprovalUseCase } from '../application/memory-approval.use-case';
import { MemoryUseCase } from '../application/memory.use-case';
import { MemoryStore } from '../infrastructure/memory-store';
import { PendingStore } from '../infrastructure/pending-store';
import { registerMemoryIpc } from './memory.ipc';

describe('memory pending IPC (S-73)', () => {
  let dir: string;
  let handlers: Map<string, (...a: unknown[]) => unknown>;
  let pending: PendingStore;
  let store: MemoryStore;
  const project = 'team/proj';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-pending-'));
    store = new MemoryStore(() => dir);
    pending = new PendingStore(() => dir);
    const useCase = new MemoryUseCase(store);
    handlers = new Map();
    const ctx = { ipc: { handle: (c: string, f: (...a: unknown[]) => unknown) => handlers.set(c, f) }, send: () => undefined } as unknown as FeatureContext;
    registerMemoryIpc(ctx, {
      approval: new MemoryApprovalUseCase(pending, useCase, store),
      config: { get: () => ({ workspaceRoot: '/ws' }) } as never,
      store, useCase, detect: {} as never,
    });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const call = (channel: string, args: unknown): unknown => handlers.get(channel)?.({}, args);

  it('resolves the project like the MCP server does (absolute under the workspace root)', () => {
    pending.add('project', path.resolve('/ws', project), { scope: 'project', title: 'T', content: 'c' });
    expect(call(IPC.memoryPendingList, { scope: 'project', projectPath: project })).toHaveLength(1);
  });

  it('answers a malformed request with an empty result instead of throwing', () => {
    expect(call(IPC.memoryPendingList, undefined)).toEqual([]);
    expect(call(IPC.memoryPendingList, { scope: 'project' })).toEqual([]);
    expect(call(IPC.memoryPendingApprove, { scope: 'project', items: 'all' })).toEqual({ approved: [], missing: [], refused: [] });
    expect(call(IPC.memoryPendingReject, { scope: 'project', ids: 7 })).toEqual({ rejected: [] });
  });

  it('approve and reject work end to end for a project', () => {
    const abs = path.resolve('/ws', project);
    pending.add('project', abs, { scope: 'project', title: 'A', content: 'c' });
    pending.add('project', abs, { scope: 'project', title: 'B', content: 'c' });
    expect((call(IPC.memoryPendingApprove, { scope: 'project', projectPath: project, items: [{ id: 'prop-1' }] }) as { approved: string[] }).approved).toEqual(['prop-1']);
    expect(store.load('project', abs).observations.map((o) => o.title)).toEqual(['A']);
    expect(call(IPC.memoryPendingReject, { scope: 'project', projectPath: project, ids: ['prop-2'] })).toEqual({ rejected: ['prop-2'] });
  });

  it('session-review approves or discards agent summaries and answers malformed requests with nothing', () => {
    const abs = path.resolve('/ws', project);
    const mem = new MemoryUseCase(store);
    mem.sessionSummary({ content: 'a', sessionId: 'a', unreviewed: true, projectPath: abs });
    mem.sessionSummary({ content: 'b', sessionId: 'b', unreviewed: true, projectPath: abs });
    const sessions = store.load('project', abs).sessions;
    const ids = sessions.map((s) => s.id);
    const item = (i: number) => ({ id: sessions[i]?.id, endedAt: sessions[i]?.endedAt });
    expect(call(IPC.memorySessionReview, { scope: 'project', projectPath: project, items: [item(0)], action: 'approve' })).toEqual({ done: [ids[0]], missing: [] });
    expect(call(IPC.memorySessionReview, { scope: 'project', projectPath: project, items: [item(1)], action: 'discard' })).toEqual({ done: [ids[1]], missing: [] });
    expect(call(IPC.memorySessionReview, undefined)).toEqual({ done: [], missing: [] });
    expect(call(IPC.memorySessionReview, { scope: 'project', items: [{ id: 'x' }], action: 'approve' })).toEqual({ done: [], missing: [] });
    expect(call(IPC.memorySessionReview, { scope: 'project', projectPath: project, items: 'all', action: 'approve' })).toEqual({ done: [], missing: [] });
    expect(call(IPC.memorySessionReview, { scope: 'project', projectPath: project, items: [{ id: 'ses-1' }], action: 'nope' })).toEqual({ done: [], missing: [] });
  });
});
