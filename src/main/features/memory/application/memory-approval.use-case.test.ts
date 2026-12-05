import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { AuditEntry } from '../../security/audit-log';
import { MemoryStore } from '../infrastructure/memory-store';
import { PendingStore } from '../infrastructure/pending-store';
import { PENDING_CAPS } from '../../../../shared/domain/memory-approval';
import { MemoryApprovalUseCase } from './memory-approval.use-case';
import { MemoryUseCase } from './memory.use-case';

describe('MemoryApprovalUseCase (S-73)', () => {
  let dir: string;
  let store: MemoryStore;
  let pending: PendingStore;
  let memory: MemoryUseCase;
  let audit: AuditEntry[];
  let uc: MemoryApprovalUseCase;
  const project = '/home/u/proj';
  const propose = (over: Record<string, unknown> = {}) => {
    const r = pending.add('project', project, { scope: 'project', type: 'decision', title: 'Use X', content: 'because Y', agentId: 'codex', topicKey: 'tk', ...over });
    if (!r.ok) throw new Error('setup');
    return r.proposal.id;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-'));
    store = new MemoryStore(() => dir);
    pending = new PendingStore(() => dir);
    memory = new MemoryUseCase(store);
    audit = [];
    uc = new MemoryApprovalUseCase(pending, memory, store, { append: (e) => { audit.push(e); } });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const live = () => store.load('project', project).observations.filter((o) => o.deletedAt === undefined);

  it('approving saves exactly what was proposed, with its original identity, and removes it from the queue', () => {
    const id = propose();
    expect(uc.approve('project', project, [{ id }])).toEqual({ approved: [id], missing: [], refused: [] });
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ title: 'Use X', content: 'because Y', type: 'decision', agentId: 'codex', topicKey: 'tk', scope: 'project' });
    expect(pending.list('project', project)).toEqual([]);
  });

  it('an edited title or content is what gets stored; an over-cap edit is refused and nothing changes', () => {
    const id = propose();
    expect(uc.approve('project', project, [{ id, title: 'Use X, carefully', content: 'edited' }]).approved).toEqual([id]);
    expect(live()[0]).toMatchObject({ title: 'Use X, carefully', content: 'edited' });
    const id2 = propose({ title: 'Other', topicKey: 'tk2' });
    const r = uc.approve('project', project, [{ id: id2, content: 'x'.repeat(PENDING_CAPS.maxContent + 1) }]);
    expect(r.refused).toEqual([id2]);
    expect(pending.get('project', project, id2)).toBeDefined();
    expect(live()).toHaveLength(1);
  });

  it('list reports which live observation an approval would replace', () => {
    memory.save({ title: 'Old', content: 'old', topicKey: 'tk', scope: 'project', projectPath: project });
    const id = propose();
    expect(uc.list('project', project)).toEqual([expect.objectContaining({ id, replaces: { id: expect.stringMatching(/^obs-/), title: 'Old' } })]);
    uc.approve('project', project, [{ id }]);
    expect(live()).toHaveLength(1);
    expect(live()[0]?.title).toBe('Use X');
  });

  it('rejecting removes without saving', () => {
    const id = propose();
    expect(uc.reject('project', project, [id, 'prop-99'])).toEqual({ rejected: [id] });
    expect(live()).toEqual([]);
    expect(pending.list('project', project)).toEqual([]);
  });

  it('an id that vanished in the meantime is reported, never thrown', () => {
    expect(uc.approve('project', project, [{ id: 'prop-7' }])).toEqual({ approved: [], missing: ['prop-7'], refused: [] });
  });

  it('works for the personal scope', () => {
    const r = pending.add('personal', undefined, { scope: 'personal', title: 'Mine', content: 'c' });
    if (!r.ok) throw new Error('setup');
    uc.approve('personal', undefined, [{ id: r.proposal.id }]);
    expect(store.load('personal').observations.map((o) => o.title)).toEqual(['Mine']);
  });

  it('the audit log gets ids only, never title or content', () => {
    const a = propose({ title: 'SECRET-TITLE', content: 'SECRET-CONTENT' });
    const b = propose({ title: 'other', topicKey: 'tk3' });
    uc.approve('project', project, [{ id: a }]);
    uc.reject('project', project, [b]);
    expect(audit.map((e) => e.tool)).toEqual(['memory-approval:approved', 'memory-approval:rejected']);
    expect(JSON.stringify(audit)).not.toContain('SECRET');
  });

  it('a throwing audit log or a corrupt pending file never breaks list/approve/reject', () => {
    const noisy = new MemoryApprovalUseCase(pending, memory, store, { append: () => { throw new Error('x'); } });
    const id = propose();
    expect(noisy.approve('project', project, [{ id }]).approved).toEqual([id]);
    fs.writeFileSync(pending.fileFor('project', project), '{broken');
    expect(noisy.list('project', project)).toEqual([]);
    expect(noisy.reject('project', project, ['prop-1'])).toEqual({ rejected: [] });
  });

  it('refuses a request that is not shaped like one', () => {
    expect(uc.approve('project', project, 'all' as never)).toEqual({ approved: [], missing: [], refused: [] });
    expect(uc.reject('project', project, [7 as never, null as never])).toEqual({ rejected: [] });
  });

  it('keeps the proposal pending and lists it as refused when the edit is over the caps (nothing is lost silently)', () => {
    const id = propose();
    const r = uc.approve('project', project, [{ id, title: '   ' }]);
    expect(r.refused).toEqual([id]);
    expect(pending.get('project', project, id)).toBeDefined();
  });

  describe('agent session summaries (S-74)', () => {
    const flagged = (content: string, sessionId: string) =>
      memory.sessionSummary({ content, sessionId, unreviewed: true, agentId: 'codex', projectPath: project });
    const unreviewedIds = () => memory.context({ projectPath: project }).sessions.filter((x) => x.unreviewed).map((x) => x.id);
    const shown = () => memory.context({ projectPath: project }).sessions.filter((x) => x.unreviewed).map((x) => ({ id: x.id, ...(x.endedAt !== undefined && { endedAt: x.endedAt }) }));

    it('approving clears the mark and audits a count only', () => {
      flagged('SECRET-SUMMARY', 's1');
      const ids = unreviewedIds();
      expect(uc.reviewSummaries('project', project, shown(), 'approve')).toEqual({ done: ids, missing: [] });
      expect(memory.recall({ projectPath: project, query: '' }).summaries).toEqual(['SECRET-SUMMARY']);
      expect(audit.map((e) => e.tool)).toEqual(['memory-approval:summary-approved']);
      expect(JSON.stringify(audit)).not.toContain('SECRET');
    });

    it('discarding deletes it and audits it', () => {
      flagged('gone', 's1');
      const ids = unreviewedIds();
      expect(uc.reviewSummaries('project', project, shown(), 'discard').done).toEqual(ids);
      expect(memory.context({ projectPath: project }).sessions).toEqual([]);
      expect(audit.map((e) => e.tool)).toEqual(['memory-approval:summary-discarded']);
    });

    it('a request that decides nothing leaves no audit entry, and a bad action does nothing', () => {
      flagged('x', 's1');
      expect(uc.reviewSummaries('project', project, [{ id: 'ses-404' }], 'approve')).toEqual({ done: [], missing: ['ses-404'] });
      expect(uc.reviewSummaries('project', project, shown(), 'explode' as never)).toEqual({ done: [], missing: [] });
      expect(unreviewedIds()).toHaveLength(1);
      expect(audit).toEqual([]);
    });
  });
});
