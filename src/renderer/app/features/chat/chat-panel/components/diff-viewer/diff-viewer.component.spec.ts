/**
 * S-1 — line comments and the review bar. The comment-building and reconciliation
 * logic is covered in shared/domain/review-comment.test.ts.
 */
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppStateService } from '../../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { ToastService } from '../../../../../core/services/toast.service';
import type { ReviewComment } from '../../../../../../../shared/domain/review-comment';
import { DiffViewerComponent } from './diff-viewer.component';

const DIFF = {
  hasChanges: true,
  files: [{
    path: 'a.ts',
    status: 'modified',
    lines: [
      { type: 'hunk', text: '@@ -1,2 +1,2 @@' },
      { type: 'del', text: 'old', oldLineNo: 1 },
      { type: 'add', text: 'new', newLineNo: 1 },
    ],
  }],
};
const HUNK = 1;
const DEL = 2;
const ADD = 3;

async function mountReview(commentable = true, dropped = 0) {
  const comments = signal<ReviewComment[]>([]);
  const same = (c: ReviewComment, file: string, line: number, side: string): boolean =>
    c.filePath === file && c.line === line && c.side === side;
  const state = {
    config: signal({}),
    focusedDiffFile: signal(null),
    getReviewComments: () => comments(),
    reviewCommentCount: () => comments().length,
    upsertReviewComment: (_p: string, c: ReviewComment) =>
      comments.update((all) => [...all.filter((x) => !same(x, c.filePath, c.line, c.side)), c]),
    removeReviewComment: (_p: string, file: string, line: number, side: string) =>
      comments.update((all) => all.filter((x) => !same(x, file, line, side))),
    clearReviewComments: () => comments.set([]),
    reconcileReviewComments: vi.fn(() => dropped),
    setComposerDraft: vi.fn(),
  };
  const toast = { show: vi.fn() };
  TestBed.configureTestingModule({
    imports: [DiffViewerComponent, TranslateModule.forRoot()],
    providers: [
      { provide: ElectronApiService, useValue: { getGitDiff: vi.fn(() => Promise.resolve(DIFF)) } },
      { provide: AppStateService, useValue: state },
      { provide: ToastService, useValue: toast },
    ],
  });
  const fixture = TestBed.createComponent(DiffViewerComponent);
  fixture.componentRef.setInput('project', 'proj');
  fixture.componentRef.setInput('commentable', commentable);
  const settle = async (): Promise<void> => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
  };
  await settle();
  const root = fixture.nativeElement as HTMLElement;
  const row = (n: number): HTMLElement => root.querySelectorAll<HTMLElement>('.dsm-diff-row')[n - 1]!;
  const editor = (): HTMLTextAreaElement | null => root.querySelector('.dsm-comment-ta');
  const open = async (n: number): Promise<void> => {
    row(n).click();
    await settle();
  };
  const write = async (n: number, text: string): Promise<void> => {
    await open(n);
    editor()!.value = text;
    const c = fixture.componentInstance;
    const file = c.diff()!.files[0]!;
    c.saveComment(file, file.lines[n - 1]!);
    await settle();
  };
  return { fixture, c: fixture.componentInstance, root, state, toast, comments, row, editor, open, write, settle };
}

describe('DiffViewerComponent — comments (commentable mode)', () => {
  beforeEach(() => TestBed.resetTestingModule());

  it('clicking a non-hunk line opens the inline editor seeded with any existing text', async () => {
    const v = await mountReview();
    await v.open(ADD);
    expect(v.editor()?.value).toBe('');
    v.c.cancelEdit();
    await v.write(ADD, 'why?');
    await v.open(ADD);
    expect(v.editor()?.value).toBe('why?');
  });

  it('clicking a hunk line is a no-op', async () => {
    const v = await mountReview();
    await v.open(HUNK);
    expect(v.editor()).toBeNull();
  });

  it('Save with text upserts a comment anchored to the new line number', async () => {
    const v = await mountReview();
    await v.write(ADD, 'first');
    await v.write(ADD, 'second');
    expect(v.comments()).toEqual([{ filePath: 'a.ts', line: 1, side: 'new', lineText: 'new', text: 'second' }]);
  });

  it('Save on a deleted line anchors to the old line number', async () => {
    const v = await mountReview();
    await v.write(DEL, 'gone');
    expect(v.comments()[0]).toMatchObject({ line: 1, side: 'old' });
  });

  it('saving an empty editor removes the line comment', async () => {
    const v = await mountReview();
    await v.write(ADD, 'x');
    await v.write(ADD, '   ');
    expect(v.comments()).toEqual([]);
  });

  it('delete removes the comment and closes the editor if open', async () => {
    const v = await mountReview();
    await v.write(ADD, 'x');
    await v.open(ADD);
    const file = v.c.diff()!.files[0]!;
    v.c.deleteComment(file, file.lines[ADD - 1]!);
    await v.settle();
    expect(v.comments()).toEqual([]);
    expect(v.editor()).toBeNull();
  });

  it('a commented line shows the gutter accent and the saved bubble, and is counted', async () => {
    const v = await mountReview();
    await v.write(ADD, 'look here');
    expect(v.row(ADD).classList).toContain('has-comment');
    expect(v.root.querySelector('.dsm-comment-text')?.textContent).toContain('look here');
    expect(v.c.reviewCount()).toBe(1);
  });
});

describe('DiffViewerComponent — review bar', () => {
  beforeEach(() => TestBed.resetTestingModule());

  const buttons = (root: HTMLElement) => root.querySelectorAll<HTMLButtonElement>('.dsm-review-bar button');

  it('is hidden when commentable is false (inline tool-call usage)', async () => {
    const v = await mountReview(false);
    expect(v.root.querySelector('.dsm-review-bar')).toBeNull();
  });

  it('cannot send with zero comments', async () => {
    const v = await mountReview();
    expect(buttons(v.root)[1]!.disabled).toBe(true);
  });

  it('cancel clears the comments and asks for the chat view without touching the composer', async () => {
    const v = await mountReview();
    await v.write(ADD, 'x');
    const back = vi.fn();
    v.c.requestChatView.subscribe(back);

    v.c.onCancel();

    expect(v.comments()).toEqual([]);
    expect(back).toHaveBeenCalled();
    expect(v.state.setComposerDraft).not.toHaveBeenCalled();
  });

  it('send puts the built prompt in the session composer, clears and asks for the chat view', async () => {
    const v = await mountReview();
    v.fixture.componentRef.setInput('draftKey', 'session-1');
    await v.write(ADD, 'rename this');
    const back = vi.fn();
    v.c.requestChatView.subscribe(back);

    v.c.onSend();

    expect(v.state.setComposerDraft).toHaveBeenCalledWith('session-1', expect.stringContaining('rename this'));
    expect(v.comments()).toEqual([]);
    expect(back).toHaveBeenCalled();
  });

  it('send aborts with a toast when reconciliation leaves no valid comments', async () => {
    const v = await mountReview();

    v.c.onSend();

    expect(v.toast.show).toHaveBeenCalled();
    expect(v.state.setComposerDraft).not.toHaveBeenCalled();
  });

  it('warns when loading the diff drops stale comments', async () => {
    const v = await mountReview(true, 2);
    expect(v.toast.show).toHaveBeenCalledWith(expect.any(String), { kind: 'warning' });
  });
});

// S-25 F2.3 (tool mode) is covered for real in `diff-viewer.tool-mode.spec.ts`:
// where the review text goes, cancelling, and `limitToPaths`. The routing of the
// result back to the blocked agent lives in `chat-panel.request-review.spec.ts`.

describe('DiffViewerComponent — collapsible file blocks', () => {
  const mkFile = (path: string) => ({
    path,
    status: 'modified',
    lines: [{ type: 'add', text: 'x', newLineNo: 1 }],
  });

  async function mount() {
    TestBed.configureTestingModule({
      imports: [DiffViewerComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: { getGitDiff: vi.fn() } },
        { provide: AppStateService, useValue: { config: signal({}), focusedDiffFile: signal(null) } },
        { provide: ToastService, useValue: { show: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(DiffViewerComponent);
    fixture.componentRef.setInput('inlineFiles', [mkFile('a.ts'), mkFile('b.ts')]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  const articles = (root: HTMLElement) =>
    Array.from(root.querySelectorAll<HTMLElement>('article.dsm-diff-file'));

  beforeEach(() => TestBed.resetTestingModule());

  it('starts with every file expanded', async () => {
    const f = await mount();
    expect(articles(f.nativeElement).every((a) => a.querySelector('.dsm-diff-body'))).toBe(true);
  });

  it('toggling hides only that file body and flips aria-expanded', async () => {
    const f = await mount();
    const [a, b] = articles(f.nativeElement);
    const btn = a!.querySelector<HTMLElement>('.dsm-diff-toggle')!;
    expect(btn.getAttribute('aria-expanded')).toBe('true');

    f.componentInstance.toggleCollapsed('a.ts');
    f.detectChanges();

    expect(a!.querySelector('.dsm-diff-body')).toBeNull();
    expect(b!.querySelector('.dsm-diff-body')).not.toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');

    f.componentInstance.toggleCollapsed('a.ts');
    f.detectChanges();
    expect(a!.querySelector('.dsm-diff-body')).not.toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('DiffViewerComponent — replies out of order', () => {
  beforeEach(() => TestBed.resetTestingModule());

  it('keeps the diff of the current tree when an earlier, slower reply lands last', async () => {
    const v = await mountReview();
    const api = TestBed.inject(ElectronApiService);
    const replies = new Map<string, (d: typeof DIFF) => void>();
    vi.mocked(api.getGitDiff).mockImplementation(
      (p: string) => new Promise((resolve) => replies.set(p, resolve as (d: typeof DIFF) => void)),
    );
    v.fixture.componentRef.setInput('project', 'base');
    await v.settle();
    v.fixture.componentRef.setInput('project', 'worktree');
    await v.settle();

    replies.get('worktree')!({ ...DIFF, files: [{ ...DIFF.files[0]!, path: 'worktree.ts' }] });
    replies.get('base')!({ ...DIFF, files: [{ ...DIFF.files[0]!, path: 'base.ts' }] });
    await v.settle();

    expect(v.c.diff()!.files[0]!.path).toBe('worktree.ts');
  });
});
