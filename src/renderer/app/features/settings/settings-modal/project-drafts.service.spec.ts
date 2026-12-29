import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDualReview } from '../../../../../shared/domain/dual-review';
import { minimalBlocks, type WorkerRoles, type WorkerRolesView } from '../../../../../shared/domain/worker-context';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { ProjectDrafts, withAgent, withBlocks, withLevel } from './project-drafts.service';

type SetResult = { ok: boolean; error?: string };

const api = {
  getWorkerRoles: vi.fn<(p: string) => Promise<WorkerRolesView>>(),
  setWorkerRoles: vi.fn<(p: string, v: WorkerRoles) => Promise<SetResult>>(),
  setDualReview: vi.fn<(p: string, v: ProjectDualReview) => Promise<SetResult>>(),
};

let stored: WorkerRoles;

describe('ProjectDrafts', () => {
  let drafts: ProjectDrafts;

  beforeEach(() => {
    vi.resetAllMocks();
    stored = { agents: {}, context: {} };
    api.getWorkerRoles.mockImplementation(async () => ({ ...stored, cliBlockSupport: [] }));
    api.setWorkerRoles.mockResolvedValue({ ok: true });
    api.setDualReview.mockResolvedValue({ ok: true });
    TestBed.configureTestingModule({
      providers: [ProjectDrafts, { provide: ElectronApiService, useValue: api }],
    });
    drafts = TestBed.inject(ProjectDrafts);
    drafts.loadRoles('p', stored);
    drafts.loadDual('p', { mode: 'sensitive' });
  });

  it('is clean after loading, and committing writes nothing', async () => {
    expect(drafts.dirty()).toBe(false);
    expect(await drafts.commit()).toBeNull();
    expect(api.setWorkerRoles).not.toHaveBeenCalled();
    expect(api.setDualReview).not.toHaveBeenCalled();
  });

  it('holds a role edit without writing it until commit', async () => {
    drafts.editRoles('p', withLevel('implementer', 'minimal'));
    expect(drafts.dirty()).toBe(true);
    expect(drafts.roles('p')!.context).toEqual({ implementer: { level: 'minimal' } });
    expect(api.setWorkerRoles).not.toHaveBeenCalled();

    expect(await drafts.commit()).toBeNull();
    expect(api.setWorkerRoles).toHaveBeenCalledWith('p', { agents: {}, context: { implementer: { level: 'minimal' } } });
    expect(drafts.dirty()).toBe(false);
    expect(drafts.roles('p')!.context).toEqual({ implementer: { level: 'minimal' } });
  });

  it('is clean again when an edit is put back', () => {
    drafts.editRoles('p', withAgent('implementer', 'pi'));
    drafts.editRoles('p', withAgent('implementer', 'main'));
    drafts.editRoles('p', withLevel('reviewer', 'minimal'));
    drafts.editRoles('p', withLevel('reviewer', 'full'));
    drafts.editDual('p', { mode: 'off', slots: ['', ''] });
    drafts.editDual('p', { mode: 'sensitive', slots: ['', ''] });
    expect(drafts.dirty()).toBe(false);
  });

  it('ignores the order of the chosen MCP servers when comparing', () => {
    const blocks = { ...minimalBlocks('implementer'), mcpServers: ['a', 'b'] };
    drafts.loadRoles('q', { agents: {}, context: { implementer: { level: 'custom', blocks } } });
    drafts.editRoles('q', withBlocks('implementer', () => ({ mcpServers: ['b', 'a'] })));
    expect(drafts.dirty()).toBe(false);
  });

  it('applies only its own edits over what was stored meanwhile', async () => {
    drafts.editRoles('p', withAgent('implementer', 'pi'));
    stored = { agents: { reviewer: 'codex' }, context: { reviewer: { level: 'minimal' } } };
    await drafts.commit();
    expect(api.setWorkerRoles).toHaveBeenCalledWith('p', {
      agents: { reviewer: 'codex', implementer: 'pi' },
      context: { reviewer: { level: 'minimal' } },
    });
  });

  it('keeps the draft when the section reloads the stored value', () => {
    drafts.editRoles('p', withAgent('implementer', 'pi'));
    drafts.editDual('p', { mode: 'always', slots: ['', 'codex'] });
    drafts.loadRoles('p', { agents: { reviewer: 'codex' }, context: {} });
    drafts.loadDual('p', { mode: 'sensitive' });
    expect(drafts.roles('p')!.agents).toEqual({ reviewer: 'codex', implementer: 'pi' });
    expect(drafts.dual('p')).toEqual({ mode: 'always', slots: ['', 'codex'] });
  });

  it('commits the dual review with the reviewers compacted', async () => {
    drafts.editDual('p', { mode: 'always', slots: ['', 'codex'] });
    await drafts.commit();
    expect(api.setDualReview).toHaveBeenCalledWith('p', { mode: 'always', reviewers: ['codex'] });
    expect(drafts.dirty()).toBe(false);
  });

  it('commits every edited project', async () => {
    drafts.loadRoles('q', stored);
    drafts.editRoles('p', withAgent('implementer', 'pi'));
    drafts.editRoles('q', withAgent('reviewer', 'codex'));
    await drafts.commit();
    expect(api.setWorkerRoles.mock.calls.map((c) => c[0])).toEqual(['p', 'q']);
  });

  it.each([
    ['rejected', () => api.setWorkerRoles.mockResolvedValue({ ok: false, error: 'INVALID_CONTEXT' }), 'INVALID_CONTEXT'],
    ['thrown', () => api.setWorkerRoles.mockRejectedValue(new Error('boom')), 'boom'],
    ['unreadable', () => api.getWorkerRoles.mockRejectedValue(new Error('unreadable')), 'unreadable'],
  ])('reports a %s roles save and keeps the draft', async (_name, fail, reason) => {
    fail();
    drafts.editRoles('p', withAgent('implementer', 'pi'));
    expect(await drafts.commit()).toEqual({ section: 'worker_roles', reason });
    expect(drafts.dirty()).toBe(true);
  });

  it('reports a rejected dual review save and keeps the draft', async () => {
    api.setDualReview.mockResolvedValue({ ok: false });
    drafts.editDual('p', { mode: 'off', slots: ['', ''] });
    expect(await drafts.commit()).toEqual({ section: 'dual_review', reason: '' });
    expect(drafts.dirty()).toBe(true);
  });
});
