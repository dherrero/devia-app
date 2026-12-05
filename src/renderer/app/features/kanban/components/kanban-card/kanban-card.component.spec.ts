import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';

import type { KanbanCardView } from '../../../../../types/devia';
import { KanbanCardComponent } from './kanban-card.component';

function card(extra: Partial<KanbanCardView> = {}): KanbanCardView {
  return {
    id: 'T-1', specId: 'S-1', title: 'x', column: 'done', dependsOn: [], sortIndex: 0,
    unreadCount: 0, subagentNames: [], hasCommit: false, ...extra,
  } as KanbanCardView;
}

function mount(c: KanbanCardView): HTMLElement {
  TestBed.configureTestingModule({ imports: [KanbanCardComponent, TranslateModule.forRoot()] });
  const fixture = TestBed.createComponent(KanbanCardComponent);
  fixture.componentRef.setInput('card', c);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('KanbanCardComponent verification badge (S-68)', () => {
  it.each(['verified', 'unverified', 'failed'] as const)('shows the %s badge', (status) => {
    const el = mount(card({ verificationStatus: status }));
    expect(el.querySelector(`.dsk-verify[data-status="${status}"]`)).not.toBeNull();
  });

  it('shows no badge when the task has no verification status', () => {
    expect(mount(card()).querySelector('.dsk-verify')).toBeNull();
  });
});
