/**
 * T-695 — the Blocked lane must render every blocked card: a card without a
 * recorded reason used to match none of the three sub-lanes and vanish while
 * the header counter still counted it.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { KanbanBlockedColumnComponent } from './kanban-blocked-column.component';
import type { BlockReason, KanbanCardView } from '../../../../../types/devia';

const card = (id: string, blockReason?: BlockReason): KanbanCardView => ({
  id,
  specId: 'S-1',
  title: `Task ${id}`,
  column: 'blocked',
  blockReason,
  dependsOn: [],
  sortIndex: 0,
  unreadCount: 0,
  subagentNames: [],
  hasCommit: false,
});

function render(cards: KanbanCardView[]): HTMLElement {
  const fixture = TestBed.createComponent(KanbanBlockedColumnComponent);
  fixture.componentRef.setInput('cards', cards);
  fixture.componentRef.setInput('specTitles', {});
  fixture.componentRef.setInput('showSpecTag', false);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('KanbanBlockedColumnComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [KanbanBlockedColumnComponent, TranslateModule.forRoot()] });
  });

  it('renders cards of every block reason', () => {
    const el = render([card('T-1', 'dependency'), card('T-2', 'user'), card('T-3', 'subagent')]);
    expect(el.querySelectorAll('.dsk-card-blocked').length).toBe(3);
  });

  it('renders a blocked card that has no block reason', () => {
    const el = render([card('T-3'), card('T-4')]);
    expect(el.querySelectorAll('.dsk-card-blocked').length).toBe(2);
    expect(el.querySelector('.dsk-col-empty')).toBeNull();
  });

  it('shows the empty state when there are no blocked cards', () => {
    const el = render([]);
    expect(el.querySelector('.dsk-col-empty')).not.toBeNull();
  });
});
