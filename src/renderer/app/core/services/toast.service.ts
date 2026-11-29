import { Injectable, signal } from '@angular/core';

/** Tag of the "this session started with X" toast; a session reset dismisses it (T-676). */
export const HANDOFF_PENDING_TOAST_TAG = 'agent-handoff-pending';

export type ToastKind = 'info' | 'success' | 'warning' | 'error';

export interface Toast {
  id: string;
  text: string;
  kind: ToastKind;
  /** Fired when the user clicks the toast body. The toast is dismissed
   *  right after, regardless of whether onClick is set. */
  onClick?: () => void;
  /** Optional explicit action button (S-2 F3.4). Independent from onClick:
   *  the button fires `onAction` and dismisses; the body stays inert. */
  action?: { label: string; onAction: () => void };
  /** Groups toasts that go stale together (see `dismissTag`). */
  tag?: string;
}

// Tiny stackable toast queue. The app-level snackbar shows one notification
// at a time and only queues sequentially — we want them to stack visually so
// multiple parallel-running projects can each report when they finish.
@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);

  show(text: string, opts: {
    kind?: ToastKind;
    durationMs?: number;
    onClick?: () => void;
    action?: Toast['action'];
    tag?: string;
  } = {}) {
    const id = crypto.randomUUID();
    const kind = opts.kind ?? 'success';
    this.toasts.update((list) => [
      ...list,
      {
        id,
        text,
        kind,
        ...(opts.onClick !== undefined && { onClick: opts.onClick }),
        ...(opts.action !== undefined && { action: opts.action }),
        ...(opts.tag !== undefined && { tag: opts.tag }),
      },
    ]);
    setTimeout(() => this.dismiss(id), opts.durationMs ?? 5000);
  }

  /** Drop every toast carrying `tag` (its premise no longer holds). */
  dismissTag(tag: string) {
    this.toasts.update((list) => list.filter((t) => t.tag !== tag));
  }

  dismiss(id: string) {
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }
}
