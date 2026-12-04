import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { describe, expect, it } from 'vitest';

import type { DualReviewReceipt } from '../../../../../../shared/domain/dual-review';
import { TicketReviewReceiptComponent } from './ticket-review-receipt.component';

const receipt = (verdict: DualReviewReceipt['verdict']): DualReviewReceipt => ({
  taskId: 'T-1',
  commit: 'abcdef0123456789',
  base: '0123456789abcdef',
  commitCount: 4,
  checkedAt: '2026-11-30T00:00:00.000Z',
  verdict,
  reviewers: [
    { agentId: 'codex', status: 'DONE', summary: 'fine', trusted: true },
    { agentId: 'gemini', status: 'BLOCKED', summary: 'no context', trusted: false },
  ],
});

function mount(r: DualReviewReceipt): HTMLElement {
  TestBed.configureTestingModule({ imports: [TicketReviewReceiptComponent, TranslateModule.forRoot()] });
  const fixture = TestBed.createComponent(TicketReviewReceiptComponent);
  fixture.componentRef.setInput('receipt', r);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('TicketReviewReceiptComponent (S-69)', () => {
  it.each(['approved', 'concerns', 'incomplete'] as const)('marks the %s verdict', (verdict) => {
    expect(mount(receipt(verdict)).querySelector(`.review-verdict[data-verdict="${verdict}"]`)).not.toBeNull();
  });

  it('lists each reviewer with its agent and status, flags an untrusted one, and shows the short commit', () => {
    const el = mount(receipt('incomplete'));
    const rows = [...el.querySelectorAll('.review-row')].map((r) => r.textContent ?? '');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('codex');
    expect(rows[0]).toContain('DONE');
    expect(rows[1]).toContain('gemini');
    expect(el.querySelectorAll('.review-row[data-trusted="false"]')).toHaveLength(1);
    expect(el.textContent).toContain('abcdef01');
    // the reviewed range is visible, so a narrowed one cannot hide
    expect(el.textContent).toContain('01234567');
    expect(el.textContent).toContain('4');
  });
});
