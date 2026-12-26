import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, effect, inject,
  input, output, untracked, viewChild,
} from '@angular/core';
import { Annotation, Compartment, EditorState, Prec } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import { languageForPath } from './language-for-path';

const External = Annotation.define<boolean>();

const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--dv-fg)', backgroundColor: 'var(--dv-bg)', fontSize: 'var(--dv-fs-sm)' },
  '.cm-scroller': { fontFamily: 'var(--dv-mono)', lineHeight: '1.55' },
  '.cm-content': { caretColor: 'var(--dv-acc)' },
  '.cm-cursor': { borderLeftColor: 'var(--dv-acc)' },
  '.cm-gutters': { backgroundColor: 'var(--dv-surf)', color: 'var(--dv-dim)', border: 'none' },
  '.cm-activeLine': { backgroundColor: 'var(--dv-surf-2)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--dv-surf-2)' },
  '&.cm-focused': { outline: 'none' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: 'var(--dv-acc-lo)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--dv-acc-lo)' },
  '.cm-panels': { backgroundColor: 'var(--dv-surf-2)', color: 'var(--dv-fg)' },
  '.cm-searchMatch': { backgroundColor: 'var(--dv-acc-lo)' },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--dv-acc)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--dv-info)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--dv-info)' },
  { tag: [t.comment, t.meta], color: 'var(--dv-dim)', fontStyle: 'italic' },
  { tag: [t.heading], fontWeight: 'bold', color: 'var(--dv-acc)' },
  { tag: [t.typeName, t.className, t.tagName], color: 'var(--dv-acc)' },
  { tag: [t.link, t.url], textDecoration: 'underline' },
]);

@Component({
  selector: 'ds-code-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<div #host class="ce-host"></div>',
  styles: ':host { display: block; height: 100%; min-height: 0; } .ce-host { height: 100%; }',
})
export class CodeEditorComponent {
  readonly value = input.required<string>();
  readonly path = input('');
  /** With `path`, identifies the file shown. */
  readonly project = input('');
  readonly valueChange = output<string>();
  readonly save = output<void>();

  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private readonly language = new Compartment();
  private view: EditorView | null = null;

  /** One state per file: undo history, selection and scroll belong to it, not to the widget. */
  private readonly states = new Map<string, EditorState>();
  private shown = '';

  constructor() {
    afterNextRender(() => {
      this.shown = untracked(() => this.stateKey());
      this.view = new EditorView({
        parent: this.host().nativeElement,
        state: this.createState(untracked(() => this.value())),
      });
      this.applyLanguage(untracked(() => this.path()));
    });

    effect(() => {
      const next = this.value();
      const key = this.stateKey();
      const view = this.view;
      if (!view) return;
      if (key !== this.shown) {
        this.states.set(this.shown, view.state);
        this.shown = key;
        const kept = this.states.get(key);
        // A file that changed meanwhile starts over: its old history would undo into stale text.
        // CodeMirror keeps `\n` only, whatever the file uses.
        view.setState(kept && kept.doc.toString() === next.replace(/\r\n?/g, '\n') ? kept : this.createState(next));
        this.applyLanguage(untracked(() => this.path()));
        return;
      }
      if (view.state.doc.toString() === next) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        annotations: External.of(true),
      });
    });

    inject(DestroyRef).onDestroy(() => {
      this.view?.destroy();
      this.view = null;
    });
  }

  private stateKey(): string {
    return `${this.project()}\0${this.path()}`;
  }

  private createState(doc: string): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        Prec.highest(
          keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => (this.save.emit(), true) }]),
        ),
        lineNumbers(),
        history(),
        drawSelection(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        bracketMatching(),
        indentOnInput(),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
        theme,
        syntaxHighlighting(highlight),
        this.language.of([]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !u.transactions.some((tr) => tr.annotation(External))) {
            this.valueChange.emit(u.state.doc.toString());
          }
        }),
      ],
    });
  }

  private applyLanguage(path: string): void {
    void languageForPath(path).then((ext) => {
      if (!this.view || path !== this.path()) return;
      this.view.dispatch({ effects: this.language.reconfigure(ext ?? []) });
    });
  }
}
