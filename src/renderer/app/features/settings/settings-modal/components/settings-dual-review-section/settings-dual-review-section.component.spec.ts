import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDualReview } from '../../../../../../../shared/domain/dual-review';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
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
      providers: [{ provide: ElectronApiService, useValue: { getDualReview, setDualReview } }],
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

  it('saves a mode change at once', async () => {
    const { comp } = await mount();
    await comp.setMode('always');
    expect(setDualReview).toHaveBeenCalledWith('proj-a', { mode: 'always' });
  });

  it('saves the chosen reviewers; "automatic" clears one', async () => {
    const { comp } = await mount();
    await comp.setReviewer(0, 'codex');
    expect(setDualReview).toHaveBeenLastCalledWith('proj-a', { mode: 'sensitive', reviewers: ['codex'] });
    await comp.setReviewer(1, 'gemini');
    expect(setDualReview).toHaveBeenLastCalledWith('proj-a', { mode: 'sensitive', reviewers: ['codex', 'gemini'] });
    await comp.setReviewer(0, '');
    expect(setDualReview).toHaveBeenLastCalledWith('proj-a', { mode: 'sensitive', reviewers: ['gemini'] });
  });

  it('refuses the same agent twice and does not call the bridge', async () => {
    const { comp } = await mount();
    await comp.setReviewer(0, 'codex');
    setDualReview.mockClear();
    await comp.setReviewer(1, 'codex');
    expect(setDualReview).not.toHaveBeenCalled();
    expect(comp.status()).toBe('same_agent');
  });

  it('offers each selector without the agent the other one holds', async () => {
    const { comp } = await mount();
    await comp.setReviewer(0, 'codex');
    expect(comp.optionsFor(1).map((a) => a.id)).toEqual(['claude', 'gemini']);
    expect(comp.optionsFor(0).map((a) => a.id)).toEqual(['claude', 'codex', 'gemini']);
  });

  it('shows the rejection from the bridge and does nothing without a project', async () => {
    setDualReview.mockResolvedValueOnce({ ok: false });
    const { comp } = await mount();
    await comp.setMode('off');
    expect(comp.status()).toBe('error');

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [SettingsDualReviewSectionComponent, TranslateModule.forRoot()],
      providers: [{ provide: ElectronApiService, useValue: { getDualReview, setDualReview } }],
    });
    getDualReview.mockClear();
    const none = await mount('');
    expect(getDualReview).not.toHaveBeenCalled();
    expect(none.fixture.nativeElement.querySelector('select')).toBeNull();
  });
});
