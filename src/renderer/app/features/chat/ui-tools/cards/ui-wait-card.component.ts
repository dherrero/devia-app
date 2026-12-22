import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { ButtonComponent } from '@devia/ui';
import { TranslateModule } from '@ngx-translate/core';

import type { WaitInput } from '../../../../../../shared/domain/ui-tools';

/** `3725` → `1:02:05`, `600` → `10:00`. */
export function formatRemaining(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/**
 * Countdown of a `devia_wait` (S-59). Display only: main owns the real timer and
 * has already answered the agent when it ends, so at zero the card just retires
 * (`elapsed`); only the button answers (`cancelled`).
 */
@Component({
  selector: 'ds-ui-wait-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, TranslateModule],
  templateUrl: './ui-wait-card.component.html',
  styleUrl: './ui-wait-card.component.scss',
})
export class UiWaitCardComponent {
  readonly input = input.required<unknown>();
  /** When the wait started (ms), so a card drawn late still shows the right time. */
  readonly since = input<number>(Date.now());
  readonly cancelled = output<void>();
  readonly elapsed = output<void>();

  private readonly now = signal(Date.now());
  protected readonly cancelRequested = signal(false);
  private retired = false;

  private readonly seconds = computed<number | null>(() => {
    const value = this.input() as Partial<WaitInput> | null;
    return typeof value?.seconds === 'number' && Number.isFinite(value.seconds) && value.seconds > 0 ? value.seconds : null;
  });

  protected readonly valid = computed(() => this.seconds() !== null);

  protected readonly remaining = computed(() => {
    const total = this.seconds();
    if (total === null) return 0;
    return Math.max(0, Math.ceil((this.since() + total * 1000 - this.now()) / 1000));
  });

  protected readonly label = computed(() => formatRemaining(this.remaining()));

  constructor() {
    const timer = setInterval(() => {
      this.now.set(Date.now());
      if (this.seconds() !== null && this.remaining() === 0 && !this.retired) {
        this.retired = true;
        clearInterval(timer);
        this.elapsed.emit();
      }
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected cancel(): void {
    if (this.cancelRequested()) return;
    this.cancelRequested.set(true);
    this.cancelled.emit();
  }
}
