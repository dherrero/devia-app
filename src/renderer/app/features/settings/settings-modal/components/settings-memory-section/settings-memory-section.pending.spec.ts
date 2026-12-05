import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DialogService } from '@devia/ui';

import type { MemoryPendingView } from '../../../../../../../shared/domain/memory-approval';
import { AppStateService } from '../../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { SettingsMemorySectionComponent } from './settings-memory-section.component';

const proposal = (over: Partial<MemoryPendingView> = {}): MemoryPendingView => ({
  id: 'prop-1', scope: 'project', type: 'decision', title: 'Use X', content: 'because Y', agentId: 'codex', createdAt: 1, ...over,
});

describe('SettingsMemorySectionComponent - pending proposals (S-73)', () => {
  let fixture: ComponentFixture<SettingsMemorySectionComponent>;
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let changed: ((e: { scope: string }) => void) | null;

  const mount = async (pending: MemoryPendingView[]): Promise<void> => {
    api['memoryPendingList']!.mockResolvedValue(pending);
    fixture = TestBed.createComponent(SettingsMemorySectionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const component = (): SettingsMemorySectionComponent => fixture.componentInstance;

  beforeEach(() => {
    changed = null;
    api = {
      getConfig: vi.fn().mockResolvedValue({ memory: {} }),
      detectEngram: vi.fn().mockResolvedValue({ installed: false }),
      listMemory: vi.fn().mockResolvedValue([]),
      listMemorySessions: vi.fn().mockResolvedValue([]),
      searchMemory: vi.fn().mockResolvedValue([]),
      memoryPendingList: vi.fn().mockResolvedValue([]),
      memoryPendingApprove: vi.fn().mockResolvedValue({ approved: ['prop-1'], missing: [], refused: [] }),
      memoryPendingReject: vi.fn().mockResolvedValue({ rejected: ['prop-1'] }),
      onMemoryPendingChanged: vi.fn((cb: (e: { scope: string }) => void) => { changed = cb; return () => undefined; }),
    };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: api },
        { provide: AppStateService, useValue: { selectedProject: signal('team/proj') } },
        { provide: DialogService, useValue: {} },
        { provide: I18nService, useValue: { currentLanguage: signal('en') } },
      ],
    });
  });

  it('lists the pending proposals of the active project and shows how many', async () => {
    await mount([proposal(), proposal({ id: 'prop-2', title: 'Other' })]);
    expect(api['memoryPendingList']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj' });
    expect(el().querySelectorAll('.mem-pending-item').length).toBe(2);
    expect(component().pendingCount()).toBe(2);
  });

  it('shows nothing pending as an empty state', async () => {
    await mount([]);
    expect(el().querySelectorAll('.mem-pending-item').length).toBe(0);
  });

  it('renders hostile title and content as inert text', async () => {
    await mount([proposal({ title: '<img src=x onerror=alert(1)>', content: '<script>alert(1)</script>‮' })]);
    expect(el().querySelector('.mem-pending img')).toBeNull();
    expect(el().querySelector('.mem-pending script')).toBeNull();
    expect(el().querySelector('.mem-pending-item')?.textContent).toContain('<script>');
  });

  it('says what an approval would replace', async () => {
    const t = TestBed.inject(TranslateService);
    t.setTranslation('en', { modals: { settings: { memory_pending_replaces: 'Approving replaces: {{title}}' } } });
    t.use('en');
    await mount([proposal({ replaces: { id: 'obs-3', title: 'Old decision' } })]);
    expect(el().querySelector('.mem-pending-item')?.textContent).toContain('Old decision');
  });

  it('approve sends the id and refreshes', async () => {
    await mount([proposal()]);
    api['memoryPendingList']!.mockResolvedValue([]);
    await component().approvePending(proposal());
    expect(api['memoryPendingApprove']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj', items: [{ id: 'prop-1' }] });
    expect(component().pendingCount()).toBe(0);
  });

  it('edit and approve sends the edited text', async () => {
    await mount([proposal()]);
    component().startEditPending(proposal());
    component().pendingEdit.set({ id: 'prop-1', title: 'Use X wisely', content: 'edited' });
    await component().saveEditedPending();
    expect(api['memoryPendingApprove']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj', items: [{ id: 'prop-1', title: 'Use X wisely', content: 'edited' }] });
    expect(component().pendingEdit()).toBeNull();
  });

  it('reject sends the id and never approves', async () => {
    await mount([proposal()]);
    await component().rejectPending(proposal());
    expect(api['memoryPendingReject']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj', ids: ['prop-1'] });
    expect(api['memoryPendingApprove']).not.toHaveBeenCalled();
  });

  it('bulk actions send every selected id', async () => {
    await mount([proposal(), proposal({ id: 'prop-2', title: 'B' }), proposal({ id: 'prop-3', title: 'C' })]);
    component().togglePendingSelected('prop-1');
    component().togglePendingSelected('prop-3');
    api['memoryPendingList']!.mockResolvedValue([proposal({ id: 'prop-2', title: 'B' })]);
    await component().approveSelectedPending();
    expect(api['memoryPendingApprove']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj', items: [{ id: 'prop-1' }, { id: 'prop-3' }] });
    component().togglePendingSelected('prop-2');
    await component().rejectSelectedPending();
    expect(api['memoryPendingReject']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj', ids: ['prop-2'] });
  });

  it('reloads the list when main reports a change', async () => {
    await mount([]);
    api['memoryPendingList']!.mockClear();
    changed?.({ scope: 'project' });
    await fixture.whenStable();
    expect(api['memoryPendingList']).toHaveBeenCalledTimes(1);
  });

  it('a failing bridge leaves an empty list instead of an error', async () => {
    api['memoryPendingList']!.mockRejectedValue(new Error('x'));
    fixture = TestBed.createComponent(SettingsMemorySectionComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component().pendingCount()).toBe(0);
  });

  it('an edit the main process refuses stays open with a message instead of vanishing', async () => {
    await mount([proposal()]);
    api['memoryPendingApprove']!.mockResolvedValue({ approved: [], missing: [], refused: ['prop-1'] });
    component().startEditPending(proposal());
    component().pendingEdit.set({ id: 'prop-1', title: '', content: 'edited' });
    await component().saveEditedPending();
    expect(component().pendingEdit()).not.toBeNull();
    expect(component().pendingError()).toBe('refused');
  });

  it('shows the topic key, which decides what an approval replaces', async () => {
    await mount([proposal({ topicKey: 'architecture/db' })]);
    expect(el().querySelector('.mem-pending-item')?.textContent).toContain('architecture/db');
  });

  describe('unreviewed session summaries (S-74)', () => {
    const session = (over: Record<string, unknown> = {}) => ({ id: 'ses-1', project: 'p', directory: '/p', startedAt: 1, endedAt: 5, summary: 'agent says hi', unreviewed: true, ...over });
    const mountSessions = async (sessions: unknown[]): Promise<void> => {
      api['listMemorySessions']!.mockResolvedValue(sessions);
      api['memorySessionReview'] = vi.fn().mockResolvedValue({ done: ['ses-1'], missing: [] });
      await mount([]);
      await new Promise((r) => setTimeout(r, 0));
      await fixture.whenStable();
      fixture.detectChanges();
    };

    it('marks an unreviewed summary and offers approve and discard, but not on reviewed ones', async () => {
      await mountSessions([session(), session({ id: 'ses-2', unreviewed: undefined, summary: 'devia caption' })]);
      expect(el().querySelectorAll('.mem-session-unreviewed').length).toBe(1);
      expect(component().unreviewedSessionCount()).toBe(1);
    });

    it('approve and discard call the bridge with the id and refresh', async () => {
      await mountSessions([session()]);
      await component().reviewSession(session() as never, 'approve');
      expect(api['memorySessionReview']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj', items: [{ id: 'ses-1', endedAt: 5 }], action: 'approve' });
      await component().reviewSession(session() as never, 'discard');
      expect(api['memorySessionReview']).toHaveBeenLastCalledWith({ scope: 'project', projectPath: 'team/proj', items: [{ id: 'ses-1', endedAt: 5 }], action: 'discard' });
    });

    it('the bulk actions send every unreviewed id and nothing else', async () => {
      await mountSessions([session(), session({ id: 'ses-2' }), session({ id: 'ses-3', unreviewed: undefined })]);
      await component().reviewAllSessions('approve');
      expect(api['memorySessionReview']).toHaveBeenCalledWith({ scope: 'project', projectPath: 'team/proj', items: [{ id: 'ses-1', endedAt: 5 }, { id: 'ses-2', endedAt: 5 }], action: 'approve' });
    });

    it('shows the WHOLE text of an unreviewed summary, so the user never approves what is hidden', async () => {
      await mountSessions([session({ summary: `${'a'.repeat(6000)}TAIL-INSTRUCTION` })]);
      expect(el().querySelector('.mem-session-text')?.textContent).toContain('TAIL-INSTRUCTION');
    });

    it('a decision that main reports as stale refreshes the list instead of failing quietly', async () => {
      await mountSessions([session()]);
      api['memorySessionReview']!.mockResolvedValue({ done: [], missing: ['ses-1'] });
      api['listMemorySessions']!.mockClear();
      await component().reviewSession(session() as never, 'approve');
      expect(api['listMemorySessions']).toHaveBeenCalled();
    });

    it('renders a hostile summary as inert text', async () => {
      await mountSessions([session({ summary: '<img src=x onerror=alert(1)>\u202E' })]);
      expect(el().querySelector('.mem-sessions-list img, .mem-list img')).toBeNull();
    });
  });
});
