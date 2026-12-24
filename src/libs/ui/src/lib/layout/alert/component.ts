import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  booleanAttribute,
  output,
  inject,
} from '@angular/core';
import { DV_LABELS } from '../../labels';

@Component({
  selector: 'dv-alert',
  templateUrl: './component.html',
  styleUrl: './component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[class]': 'hostClasses()',
    role: 'alert',
  },
})
export class AlertComponent {
  protected readonly labels = inject(DV_LABELS);
  readonly variant = input<'success' | 'warn' | 'danger' | 'info' | 'neutral'>(
    'neutral',
  );
  readonly title = input<string>('');
  readonly dismissible = input(false, { transform: booleanAttribute });
  readonly dismissed = output<void>();

  protected readonly hostClasses = computed(
    () => `dv-alert dv-alert--${this.variant()}`,
  );
}
