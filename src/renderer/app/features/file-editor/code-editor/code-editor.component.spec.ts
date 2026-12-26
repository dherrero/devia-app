import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { EditorView } from '@codemirror/view';
import { undo } from '@codemirror/commands';
import { CodeEditorComponent } from './code-editor.component';

function viewOf(fixture: ComponentFixture<CodeEditorComponent>): EditorView {
  const dom = (fixture.nativeElement as HTMLElement).querySelector('.cm-editor') as HTMLElement;
  const view = EditorView.findFromDOM(dom);
  if (!view) throw new Error('no EditorView mounted');
  return view;
}

describe('CodeEditorComponent', () => {
  let fixture: ComponentFixture<CodeEditorComponent>;

  async function mount(value: string, path = 'a.txt'): Promise<void> {
    fixture = TestBed.createComponent(CodeEditorComponent);
    fixture.componentRef.setInput('value', value);
    fixture.componentRef.setInput('path', path);
    fixture.detectChanges();
    await fixture.whenStable();
  }

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ imports: [CodeEditorComponent, TranslateModule.forRoot()] });
  });

  it('shows the value in the document', async () => {
    await mount('hola');
    expect(viewOf(fixture).state.doc.toString()).toBe('hola');
  });

  it('emits valueChange when the user types', async () => {
    await mount('hola');
    const changes: string[] = [];
    fixture.componentInstance.valueChange.subscribe((v) => changes.push(v));

    viewOf(fixture).dispatch({ changes: { from: 4, insert: '!' }, userEvent: 'input.type' });

    expect(changes).toEqual(['hola!']);
  });

  it('Mod-s emits save and does not insert text', async () => {
    await mount('hola');
    const save = vi.fn();
    fixture.componentInstance.save.subscribe(save);
    const view = viewOf(fixture);

    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }));
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true }));

    expect(save).toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe('hola');
  });

  it('an external value change updates the document without emitting valueChange', async () => {
    await mount('hola');
    const changes: string[] = [];
    fixture.componentInstance.valueChange.subscribe((v) => changes.push(v));

    fixture.componentRef.setInput('value', 'adios');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(viewOf(fixture).state.doc.toString()).toBe('adios');
    expect(changes).toEqual([]);
  });

  it('a CRLF file keeps its history across a tab switch', async () => {
    const show = async (value: string, path: string): Promise<void> => {
      fixture.componentRef.setInput('value', value);
      fixture.componentRef.setInput('path', path);
      fixture.detectChanges();
      await fixture.whenStable();
    };
    await mount('one\r\ntwo', 'a.txt');
    viewOf(fixture).dispatch({ changes: { from: 0, insert: 'x' }, userEvent: 'input.type' });
    await show('b', 'b.txt');
    await show('xone\r\ntwo', 'a.txt');

    undo(viewOf(fixture));

    expect(viewOf(fixture).state.doc.toString()).toBe('one\ntwo');
  });

  it('destroys the view with the component', async () => {
    await mount('hola');
    const dom = (fixture.nativeElement as HTMLElement).querySelector('.cm-editor');
    expect(dom).not.toBeNull();

    fixture.destroy();

    expect((fixture.nativeElement as HTMLElement).querySelector('.cm-editor')).toBeNull();
  });

  it('undo never brings another file into the buffer after switching tabs', async () => {
    await mount('file A', 'a.txt');
    const show = async (value: string, path: string): Promise<void> => {
      fixture.componentRef.setInput('path', path);
      fixture.componentRef.setInput('value', value);
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const changes: string[] = [];
    fixture.componentInstance.valueChange.subscribe((v) => changes.push(v));

    await show('file B', 'b.txt');
    undo(viewOf(fixture));

    expect(viewOf(fixture).state.doc.toString()).toBe('file B');
    expect(changes).toEqual([]);
  });

  it('keeps each tab its own undo history', async () => {
    await mount('A', 'a.txt');
    viewOf(fixture).dispatch({ changes: { from: 1, insert: '!' }, userEvent: 'input.type' });
    for (const [path, value] of [['b.txt', 'B'], ['a.txt', 'A!']]) {
      fixture.componentRef.setInput('path', path);
      fixture.componentRef.setInput('value', value);
      fixture.detectChanges();
    }

    undo(viewOf(fixture));

    expect(viewOf(fixture).state.doc.toString()).toBe('A');
  });
});
