import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDualReview } from '../../../../../../../shared/domain/dual-review';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { ProjectDrafts } from '../../project-drafts.service';
import type { DetectedAgentView } from '../../../../../../types/devia';
import { SettingsDualReviewSectionComponent } from './settings-dual-review-section.component';

const agent = (id: string, selectable = true): DetectedAgentView =>
  ({
    id, name: id, bin: id, streamFormat: 'plain', models: [], available: true,
    providerType: 'cli', applicability: 'direct', selectable,
  }) as DetectedAgentView;

const AGENTS = [agent('claude'), agent('codex'), agent('gemini'), agent('ghost', false)];

const getDualReview = vi.fn<(project: string) => Promise<ProjectDualReview>>(async () => ({ mode: 'sensitive' }));
const setDualReview = vi.fn<(project: string, value: ProjectDualReview | null) => Promise<{ ok: boolean }>>(async () => ({ ok: true }));

async function mount(project = 'proj-a') {
  const fixture = TestBed.createComponent(SettingsDualReviewSectionComponent);
  fixture.componentRef.setInput('project', project);
  fixture.componentRef.setInput('agents', AGENTS);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, comp: fixture.componentInstance };
}

describe('SettingsDualReviewSectionComponent (S-69)', () => {
  beforeEach(() => {
    getDualReview.mockClear();
    setDualReview.mockClear();
    getDualReview.mockResolvedValue({ mode: 'sensitive' });
    setDualReview.mockResolvedValue({ ok: true });
    TestBed.configureTestingModule({
      imports: [SettingsDualReviewSectionComponent, TranslateModule.forRoot()],
      providers: [ProjectDrafts, { provide: ElectronApiService, useValue: { getDualReview, setDualReview } }],
    });
  });

  it('loads the project setting', async () => {
    getDualReview.mockResolvedValueOnce({ mode: 'always', reviewers: ['codex'] });
    const { comp } = await mount();
    expect(getDualReview).toHaveBeenCalledWith('proj-a');
    expect(comp.mode()).toBe('always');
    expect(comp.reviewers()).toEqual(['codex']);
  });

  it('lists only selectable agents', async () => {
    const { comp } = await mount();
    expect(comp.options().map((a) => a.id)).toEqual(['claude', 'codex', 'gemini']);
  });

  it('keeps a mode change as a draft, written only by the dialog', async () => {
    const { comp } = await mount();
    comp.setMode('always');
    expect(comp.mode()).toBe('always');
    expect(TestBed.inject(ProjectDrafts).dirty()).toBe(true);
    expect(setDualReview).not.toHaveBeenCalled();
  });

  it('keeps the draft when the section is shown again', async () => {
    const first = await mount();
    first.comp.setReviewer(1, 'codex');
    first.fixture.destroy();
    const { comp } = await mount();
    expect([comp.slot(0), comp.slot(1)]).toEqual(['', 'codex']);
  });

  it('drafts the chosen reviewers; "automatic" clears one', async () => {
    const { comp } = await mount();
    comp.setReviewer(0, 'codex');
    comp.setReviewer(1, 'gemini');
    expect(comp.reviewers()).toEqual(['codex', 'gemini']);
    comp.setReviewer(0, '');
    expect(comp.reviewers()).toEqual(['gemini']);
  });

  it('refuses the same agent twice', async () => {
    const { comp } = await mount();
    comp.setReviewer(0, 'codex');
    comp.setReviewer(1, 'codex');
    expect(comp.slot(1)).toBe('');
    expect(comp.status()).toBe('same_agent');
  });

  it('offers each selector without the agent the other one holds', async () => {
    const { comp } = await mount();
    comp.setReviewer(0, 'codex');
    expect(comp.optionsFor(1).map((a) => a.id)).toEqual(['claude', 'gemini']);
    expect(comp.optionsFor(0).map((a) => a.id)).toEqual(['claude', 'codex', 'gemini']);
  });

  it('does nothing without a project', async () => {
    const none = await mount('');
    expect(getDualReview).not.toHaveBeenCalled();
    expect(none.fixture.nativeElement.querySelector('select')).toBeNull();
  });
});
