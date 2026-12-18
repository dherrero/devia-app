import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import type { EditorOpenError } from '../../../../features/file-editor/editor-tabs.service';
import { EditorTabsService } from '../../../../features/file-editor/editor-tabs.service';
import { AppStateService } from '../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../core/services/electron-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { ProjectTreeComponent } from './project-tree.component';

describe('ProjectTreeComponent file editing', () => {
  const noop = (): void => undefined;
  const openError = signal<EditorOpenError | null>(null);
  const savedCount = signal(0);
  const tabs = { open: vi.fn(async (): Promise<void> => undefined), openError, savedCount };
  const state = { config: signal({ workspaceRoot: '/ws' }), focusedDiffFile: signal<string | null>(null), refreshGit: vi.fn(async () => undefined) };
  const api = {
    onProcessEnd: noop,
    onGitInfoChanged: noop,
    listIdes: async () => [],
    listProjectTree: vi.fn(async () => ({ subPath: '', children: [] })),
  };
  const toast = { show: vi.fn() };
  let fixture: ComponentFixture<ProjectTreeComponent>;

  beforeEach(async () => {
    tabs.open.mockClear();
    api.listProjectTree.mockClear();
    state.refreshGit.mockClear();
    state.focusedDiffFile.set(null);
    toast.show.mockClear();
    openError.set(null);
    savedCount.set(0);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ProjectTreeComponent, TranslateModule.forRoot()],
      providers: [
        { provide: EditorTabsService, useValue: tabs },
        { provide: AppStateService, useValue: state },
        { provide: ElectronApiService, useValue: api },
        { provide: ToastService, useValue: toast },
      ],
    });
    fixture = TestBed.createComponent(ProjectTreeComponent);
    fixture.componentRef.setInput('project', 'proj');
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('opening a file opens an editor tab for (project, path)', async () => {
    await fixture.componentInstance.onFileOpen('src/a.ts');

    expect(tabs.open).toHaveBeenCalledWith('proj', 'src/a.ts');
    expect(state.focusedDiffFile()).toBeNull();
  });

  it('a file that cannot be opened (binary / too large) shows an error toast', async () => {
    tabs.open.mockImplementationOnce(async () => openError.set({ path: 'a.png', reason: 'binary' }));

    await fixture.componentInstance.onFileOpen('a.png');

    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show.mock.calls[0]?.[1]).toMatchObject({ kind: 'error' });
  });

  it('a file that opens fine shows no toast', async () => {
    await fixture.componentInstance.onFileOpen('a.ts');

    expect(toast.show).not.toHaveBeenCalled();
  });

  it('onFileDiff keeps the previous behaviour: focus the file in the diff view', () => {
    fixture.componentInstance.onFileDiff('src/a.ts');

    expect(state.focusedDiffFile()).toBe('src/a.ts');
    expect(tabs.open).not.toHaveBeenCalled();
  });

  it('a successful save refreshes the tree and the git state', async () => {
    api.listProjectTree.mockClear();

    savedCount.set(1);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(api.listProjectTree).toHaveBeenCalled();
    expect(state.refreshGit).toHaveBeenCalledWith('/ws/proj');
  });
});
