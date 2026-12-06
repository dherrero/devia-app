import type { MemoryScope } from '../../../../shared/domain/memory';
import { normalizeProposalInput, type MemoryApproveResult, type MemoryPendingView } from '../../../../shared/domain/memory-approval';
import type { AgentAuditLog } from '../../security/audit-log';
import type { MemoryStore } from '../infrastructure/memory-store';
import type { PendingStore } from '../infrastructure/pending-store';
import type { MemoryUseCase } from './memory.use-case';

export type PendingView = MemoryPendingView;
export type ApproveResult = MemoryApproveResult;

const MAX_BATCH = 200;

/**
 * The user's side of the approval queue (S-73). Approving is the ONLY way a
 * proposal reaches the memory every agent recalls; it goes through the normal
 * `MemoryUseCase.save` with the proposal's original identity.
 */
export class MemoryApprovalUseCase {
  constructor(
    private readonly pending: PendingStore,
    private readonly memory: MemoryUseCase,
    private readonly store: MemoryStore,
    private readonly audit?: Pick<AgentAuditLog, 'append'>,
  ) {}

  list(scope: MemoryScope, projectPath?: string): PendingView[] {
    const proposals = this.pending.list(scope, projectPath);
    if (proposals.length === 0) return [];
    let live: Array<{ id: string; title: string; topicKey?: string }> = [];
    try {
      this.store.invalidate(scope, projectPath);
      live = this.store.load(scope, projectPath).observations.filter((o) => o.deletedAt === undefined);
    } catch {
      live = [];
    }
    return proposals.map((p) => {
      const owner = p.topicKey !== undefined ? live.find((o) => o.topicKey === p.topicKey) : undefined;
      return owner ? { ...p, replaces: { id: owner.id, title: owner.title } } : p;
    });
  }

  approve(
    scope: MemoryScope,
    projectPath: string | undefined,
    items: Array<{ id: string; title?: string; content?: string }>,
  ): ApproveResult {
    const result: ApproveResult = { approved: [], missing: [], refused: [] };
    if (!Array.isArray(items)) return result;
    for (const item of items.slice(0, MAX_BATCH)) {
      if (item === null || typeof item !== 'object' || typeof item.id !== 'string') continue;
      const proposal = this.pending.get(scope, projectPath, item.id);
      if (!proposal) {
        result.missing.push(item.id);
        continue;
      }
      const edited = normalizeProposalInput({
        ...proposal,
        title: typeof item.title === 'string' ? item.title : proposal.title,
        content: typeof item.content === 'string' ? item.content : proposal.content,
      });
      if (!edited.ok) {
        result.refused.push(item.id);
        continue;
      }
      const v = edited.value;
      this.memory.save({
        title: v.title,
        content: v.content,
        type: v.type,
        scope,
        toolName: 'mem_save',
        ...(v.project !== undefined && { project: v.project }),
        ...(v.topicKey !== undefined && { topicKey: v.topicKey }),
        ...(v.sessionId !== undefined && { sessionId: v.sessionId }),
        ...(v.agentId !== undefined && { agentId: v.agentId }),
        ...(projectPath !== undefined && { projectPath }),
      });
      // Saved first: if the removal fails, the duplicate check keeps a retry harmless.
      this.pending.remove(scope, projectPath, [item.id]);
      result.approved.push(item.id);
    }
    this.trail('memory-approval:approved', result.approved.length, projectPath);
    return result;
  }

  reject(scope: MemoryScope, projectPath: string | undefined, ids: string[]): { rejected: string[] } {
    const wanted = Array.isArray(ids) ? ids.filter((i): i is string => typeof i === 'string').slice(0, MAX_BATCH) : [];
    const removed = wanted.length > 0 ? this.pending.remove(scope, projectPath, wanted) : [];
    this.trail('memory-approval:rejected', removed.length, projectPath);
    return { rejected: removed.map((p) => p.id) };
  }

  /**
   * S-74: the user's decision on session summaries an agent wrote under the gate. Approving
   * makes one injectable into prompts; discarding deletes it. Only an UNREVIEWED id can be
   * touched (the store enforces it), so a stale or forged id never reaches a reviewed record.
   */
  reviewSummaries(
    scope: MemoryScope,
    projectPath: string | undefined,
    items: Array<{ id: string; endedAt?: number }>,
    action: 'approve' | 'discard',
  ): { done: string[]; missing: string[] } {
    if (action !== 'approve' && action !== 'discard') return { done: [], missing: [] };
    const result = this.memory.reviewSessions(scope, projectPath, items, action);
    this.trail(action === 'approve' ? 'memory-approval:summary-approved' : 'memory-approval:summary-discarded', result.done.length, projectPath);
    return result;
  }

  /** Counts only: what was proposed is never written to the audit log. */
  private trail(tool: string, count: number, projectPath: string | undefined): void {
    if (count === 0) return;
    try {
      this.audit?.append({ ts: Date.now(), agentId: 'devia', project: projectPath ?? 'personal', tool });
    } catch { /* the audit trail never breaks the user's decision */ }
  }
}
