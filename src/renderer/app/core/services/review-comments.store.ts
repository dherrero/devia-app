import { signal } from '@angular/core';
import type { DiffResult } from '../../../types/devia';
import { diffSignature, reconcileComments } from '../../../../shared/domain/review-comment';
import type { ReviewComment, ReviewSide } from '../../../../shared/domain/review-comment';

/**
 * Per-project line comments written in the diff viewer before "Enviar a
 * revisar" (S-1). Anchored to a diff snapshot via `signature`; when the diff
 * changes underneath (commit/stash/agent edit) `reconcileReviewComments` prunes
 * anchors that no longer resolve, so the agent never receives a reference to a
 * line that moved or vanished.
 */
export class ReviewCommentsStore {
  private readonly reviewComments =
    signal<Map<string, { signature: string; comments: ReviewComment[] }>>(new Map());

  getReviewComments(project: string): ReviewComment[] {
    return this.reviewComments().get(project)?.comments ?? [];
  }

  reviewCommentCount(project: string): number {
    return this.getReviewComments(project).length;
  }

  /** Adds or replaces the comment anchored to (filePath, line, side) —
   *  one comment per line. */
  upsertReviewComment(project: string, comment: ReviewComment): void {
    this.reviewComments.update((prev) => {
      const next = new Map(prev);
      const entry = next.get(project) ?? { signature: '', comments: [] };
      const without = entry.comments.filter(
        (c) => !(c.filePath === comment.filePath && c.line === comment.line && c.side === comment.side),
      );
      next.set(project, { signature: entry.signature, comments: [...without, comment] });
      return next;
    });
  }

  removeReviewComment(project: string, filePath: string, line: number, side: ReviewSide): void {
    this.reviewComments.update((prev) => {
      const entry = prev.get(project);
      if (!entry) return prev;
      const next = new Map(prev);
      next.set(project, {
        signature: entry.signature,
        comments: entry.comments.filter(
          (c) => !(c.filePath === filePath && c.line === line && c.side === side),
        ),
      });
      return next;
    });
  }

  clearReviewComments(project: string): void {
    this.reviewComments.update((prev) => {
      if (!prev.has(project)) return prev;
      const next = new Map(prev);
      next.delete(project);
      return next;
    });
  }

  /** Reconciles stored comments against a freshly-fetched diff. No-op when the
   *  diff signature is unchanged. Drops anchors that no longer resolve and
   *  re-anchors the signature. Returns how many were dropped (drives a toast). */
  reconcileReviewComments(project: string, diff: DiffResult): number {
    const entry = this.reviewComments().get(project);
    if (!entry || entry.comments.length === 0) return 0;
    const sig = diffSignature(diff);
    if (sig === entry.signature) return 0;
    const { kept, dropped } = reconcileComments(entry.comments, diff);
    this.reviewComments.update((prev) => {
      const next = new Map(prev);
      if (kept.length === 0) next.delete(project);
      else next.set(project, { signature: sig, comments: kept });
      return next;
    });
    return dropped.length;
  }
}
