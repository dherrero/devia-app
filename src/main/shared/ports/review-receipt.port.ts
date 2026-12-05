import type { DualReviewReceipt } from '../../../shared/domain/dual-review';

/**
 * Lets cross-agent record a dual-review receipt on a kanban task without
 * importing the sdd feature (S-69). `projectAbs` is the project's base checkout.
 */
export interface ReviewReceiptSink {
  /** Returns false when the task does not exist or the board is not available yet. */
  record(projectAbs: string, taskId: string, receipt: DualReviewReceipt): boolean;
}
