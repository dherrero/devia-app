import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';

import type { DualReviewReceipt } from '../../../../../../shared/domain/dual-review';

/** The dual-review receipt of a task (S-69): verdict, each reviewer and the reviewed commit. */
@Component({
  selector: 'ds-ticket-review-receipt',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule],
  templateUrl: './ticket-review-receipt.component.html',
  styleUrl: './ticket-review-receipt.component.scss',
})
export class TicketReviewReceiptComponent {
  readonly receipt = input.required<DualReviewReceipt>();
}
