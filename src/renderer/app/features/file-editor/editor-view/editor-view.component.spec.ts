import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { computed, signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { EditorTabsService, type EditorTab } from '../editor-tabs.service';
import { CodeEditorComponent } from '../code-editor/code-editor.component';
import { EditorViewComponent } from './editor-view.component';

const tab = (over: Partial<EditorTab> = {}): EditorTab => ({
  project: 'p', path: 'src/a.ts', content: 'x', savedContent: 'x', mtimeMs: 1, conflict: false, error: null, ...over,
});

describe('EditorViewComponent', () => {
  const tabs = signal<EditorTab[]>([]);
  const activeKey = signal<string | null>(null);
  const svc = {
    tabs,
    activeTab: computed(() => tabs().find((t) => `${t.project}\0${t.path}` === activeKey()) ?? null),
    dirty: (t: EditorTab) => t.content !== t.savedContent,
    activate: vi.fn((p: string, f: string) => activeKey.set(`${p}\0${f}`)),
    edit: vi.fn(),
    save: vi.fn(async () => undefined),
    reload: vi.fn(async () => undefined),
    keepMine: vi.fn(async () => undefined),
    close: vi.fn(() => true),
  };
  let fixture: ComponentFixture<EditorViewComponent>;

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const q = (sel: string): HTMLElement | null => el().querySelector(sel);

  function mount(list: EditorTab[], active = 0): void {
    tabs.set(list);
    const t = list[active];
    activeKey.set(t ? `${t.project}\0${t.path}` : null);
    fixture = TestBed.createComponent(EditorViewComponent);
    fixture.detectChanges();
  }

  beforeEach(() => {
    Object.values(svc).forEach((v) => { if (typeof v === 'function' && 'mockClear' in v) (v as ReturnType<typeof vi.fn>).mockClear(); });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [EditorViewComponent, TranslateModule.forRoot()],
      providers: [{ provide: EditorTabsService, useValue: svc }],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('shows an empty state when no file is open', () => {
    mount([]);
    expect(q('.ev-empty')).not.toBeNull();
    expect(q('.ev-tab')).toBeNull();
  });

  it('renders one tab per open file and marks the active one', () => {
    mount([tab(), tab({ path: 'b.ts' })], 1);

    const tabEls = Array.from(el().querySelectorAll('.ev-tab'));
    expect(tabEls.map((e) => e.querySelector('.ev-name')?.textContent?.trim())).toEqual(['a.ts', 'b.ts']);
    expect(tabEls[1]?.classList.contains('active')).toBe(true);
    expect(tabEls[0]?.classList.contains('active')).toBe(false);
  });

  it('a dirty tab shows the unsaved indicator, a clean one does not', () => {
    mount([tab({ content: 'changed' }), tab({ path: 'b.ts' })]);

    const tabEls = el().querySelectorAll('.ev-tab');
    expect(tabEls[0]?.querySelector('.ev-dirty')).not.toBeNull();
    expect(tabEls[1]?.querySelector('.ev-dirty')).toBeNull();
  });

  it('clicking a tab activates it', () => {
    mount([tab(), tab({ path: 'b.ts' })]);

    (el().querySelectorAll('.ev-tab-btn')[1] as HTMLElement).click();

    expect(svc.activate).toHaveBeenCalledWith('p', 'b.ts');
  });

  it('closing a clean tab closes it without asking', () => {
    const confirm = vi.spyOn(window, 'confirm');
    mount([tab()]);

    (q('.ev-close') as HTMLElement).click();

    expect(confirm).not.toHaveBeenCalled();
    expect(svc.close).toHaveBeenCalledWith('p', 'src/a.ts');
  });

  it('closing a dirty tab asks first and forces the close only when confirmed', () => {
    const confirm = vi.spyOn(window, 'confirm');
    mount([tab({ content: 'changed' })]);

    confirm.mockReturnValueOnce(false);
    (q('.ev-close') as HTMLElement).click();
    expect(svc.close).not.toHaveBeenCalled();

    confirm.mockReturnValueOnce(true);
    (q('.ev-close') as HTMLElement).click();
    expect(svc.close).toHaveBeenCalledWith('p', 'src/a.ts', { force: true });
  });

  it('typing in the editor calls edit for the active file', () => {
    mount([tab()]);
    const editor = fixture.debugElement.query(By.directive(CodeEditorComponent)).componentInstance as CodeEditorComponent;

    editor.valueChange.emit('new');

    expect(svc.edit).toHaveBeenCalledWith('p', 'src/a.ts', 'new');
  });

  it('the save button is disabled while clean and saves when dirty; the editor save shortcut saves too', () => {
    mount([tab()]);
    expect((q('.ev-save') as HTMLButtonElement).disabled).toBe(true);

    mount([tab({ content: 'changed' })]);
    (q('.ev-save') as HTMLButtonElement).click();
    expect(svc.save).toHaveBeenCalledWith('p', 'src/a.ts');

    svc.save.mockClear();
    const editor = fixture.debugElement.query(By.directive(CodeEditorComponent)).componentInstance as CodeEditorComponent;
    editor.save.emit();
    expect(svc.save).toHaveBeenCalledWith('p', 'src/a.ts');
  });

  it('a conflict shows a banner whose buttons reload or keep the user version', () => {
    mount([tab({ content: 'mine', conflict: true })]);

    expect(q('.ev-conflict')).not.toBeNull();
    (q('.ev-reload') as HTMLElement).click();
    expect(svc.reload).toHaveBeenCalledWith('p', 'src/a.ts');
    (q('.ev-keep') as HTMLElement).click();
    expect(svc.keepMine).toHaveBeenCalledWith('p', 'src/a.ts');
  });

  it('no conflict banner without a conflict, and a save error is shown', () => {
    mount([tab({ error: 'not_found' })]);

    expect(q('.ev-conflict')).toBeNull();
    expect(q('.ev-error')).not.toBeNull();
  });
});
