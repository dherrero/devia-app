import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { InputBarComponent } from './input-bar.component';
import { ChatScrollService } from '../../services/chat-scroll.service';
import { ComposerHistoryStore } from '../../../composer/composer-history.store';

const PROJECT = '/ws/a';

describe('InputBarComponent history + Ctrl+C (S-101)', () => {
  let fixture: ComponentFixture<InputBarComponent>;
  let history: ComposerHistoryStore;
  let ta: HTMLTextAreaElement;

  beforeEach(async () => {
    try { localStorage.clear(); } catch { /* unavailable */ }
    await TestBed.configureTestingModule({
      imports: [InputBarComponent, TranslateModule.forRoot()],
      providers: [ChatScrollService],
    }).compileComponents();
    history = TestBed.inject(ComposerHistoryStore);
    fixture = TestBed.createComponent(InputBarComponent);
    fixture.componentRef.setInput('draft', '');
    fixture.componentRef.setInput('historyKey', PROJECT);
    fixture.detectChanges();
    ta = (fixture.nativeElement as HTMLElement).querySelector('textarea')!;
  });

  /** Put `text` in the draft AND the real textarea, with the caret at `caret`. */
  function type(text: string, caret = text.length, caretEnd = caret): void {
    fixture.componentInstance.draft.set(text);
    ta.value = text;
    ta.setSelectionRange(caret, caretEnd);
  }

  function press(init: KeyboardEventInit): KeyboardEvent {
    const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    ta.dispatchEvent(ev);
    return ev;
  }

  const draft = (): string => fixture.componentInstance.draft();

  describe('Ctrl+C', () => {
    it('clears a non-empty draft when nothing is selected', () => {
      type('hola');
      const ev = press({ key: 'c', ctrlKey: true });
      expect(draft()).toBe('');
      expect(ev.defaultPrevented).toBe(true);
    });

    it('lets the browser copy when there is a selection', () => {
      type('hola', 0, 4);
      const ev = press({ key: 'c', ctrlKey: true });
      expect(draft()).toBe('hola');
      expect(ev.defaultPrevented).toBe(false);
    });

    it('does nothing on an empty draft', () => {
      type('');
      const ev = press({ key: 'c', ctrlKey: true });
      expect(ev.defaultPrevented).toBe(false);
      expect(history.hasStash(PROJECT)).toBe(false);
    });

    it('ignores Cmd+C and Ctrl+Shift+C', () => {
      type('hola');
      press({ key: 'c', metaKey: true });
      press({ key: 'c', ctrlKey: true, shiftKey: true });
      expect(draft()).toBe('hola');
    });

    it('ArrowUp on the now-empty input restores the cleared text', () => {
      type('mi borrador');
      press({ key: 'c', ctrlKey: true });
      const ev = press({ key: 'ArrowUp' });
      expect(draft()).toBe('mi borrador');
      expect(ev.defaultPrevented).toBe(true);
      expect(history.hasStash(PROJECT)).toBe(false);
    });

    it('the stash wins over the history on an empty input, then the history follows', () => {
      history.add(PROJECT, 'enviado');
      type('borrado');
      press({ key: 'c', ctrlKey: true });
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('borrado');
      // Clear it again → stash again; a second ArrowUp restores it again.
      press({ key: 'c', ctrlKey: true });
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('borrado');
    });
  });

  describe('ArrowUp / ArrowDown history', () => {
    beforeEach(() => {
      history.add(PROJECT, 'uno');
      history.add(PROJECT, 'dos');
      history.add(PROJECT, 'tres');
    });

    it('ArrowUp walks from the newest to the oldest and stops at the oldest', () => {
      type('');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('tres');
      type('tres'); // caret back at the end of a single line
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('dos');
      type('dos');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('uno');
      type('uno');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('uno');
    });

    it('ArrowDown walks forward and finally restores the draft that was being typed', () => {
      type('a medias');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('tres');
      type('tres');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('dos');
      type('dos');
      press({ key: 'ArrowDown' });
      expect(draft()).toBe('tres');
      type('tres');
      press({ key: 'ArrowDown' });
      expect(draft()).toBe('a medias');
    });

    it('ArrowDown does nothing when not browsing the history', () => {
      type('algo');
      const ev = press({ key: 'ArrowDown' });
      expect(draft()).toBe('algo');
      expect(ev.defaultPrevented).toBe(false);
    });

    it('ArrowUp only fires on the first line of a multi-line draft', () => {
      type('linea 1\nlinea 2'); // caret at the end = second line
      const ev = press({ key: 'ArrowUp' });
      expect(draft()).toBe('linea 1\nlinea 2');
      expect(ev.defaultPrevented).toBe(false);

      type('linea 1\nlinea 2', 3); // caret on the first line
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('tres');
    });

    it('ArrowDown only fires on the last line while browsing', () => {
      type('');
      press({ key: 'ArrowUp' });
      press({ key: 'ArrowUp' }); // no-op on this fake caret, keep browsing state
      type('x\ny', 0); // recalled text is multi-line, caret on its first line
      const ev = press({ key: 'ArrowDown' });
      expect(draft()).toBe('x\ny');
      expect(ev.defaultPrevented).toBe(false);
    });

    it('does not hijack arrows while a range is selected or a modifier is held', () => {
      type('algo', 0, 4);
      press({ key: 'ArrowUp' });
      type('algo');
      press({ key: 'ArrowUp', shiftKey: true });
      press({ key: 'ArrowUp', altKey: true });
      press({ key: 'ArrowUp', ctrlKey: true });
      press({ key: 'ArrowUp', metaKey: true });
      expect(draft()).toBe('algo');
    });

    it('typing leaves browse mode: the edited text becomes the new draft', () => {
      type('');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('tres');
      type('tres!');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      press({ key: 'ArrowDown' });
      expect(draft()).toBe('tres!');
    });

    it('an emptied draft (send) restarts the walk from the newest message', () => {
      type('');
      press({ key: 'ArrowUp' });
      type('tres');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('dos');
      fixture.componentInstance.draft.set(''); // parent clears it after sending
      fixture.detectChanges();
      type('');
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('tres');
    });

    it('is a no-op without history or without a historyKey', () => {
      fixture.componentRef.setInput('historyKey', '/ws/empty');
      fixture.detectChanges();
      type('');
      const ev = press({ key: 'ArrowUp' });
      expect(draft()).toBe('');
      expect(ev.defaultPrevented).toBe(false);

      fixture.componentRef.setInput('historyKey', '');
      fixture.detectChanges();
      press({ key: 'ArrowUp' });
      expect(draft()).toBe('');
    });
  });
});
