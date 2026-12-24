import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { IconComponent, TooltipDirective } from '@devia/ui';
import { LucideCoffee } from '@lucide/angular';
import { keepAwakeWarning, type KeepAwakeStatus } from '../../../../../shared/domain/keep-awake';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { ToastService } from '../../../core/services/toast.service';

const TOAST_TAG = 'keep-awake';

/** S-103: footer switch that keeps the computer from idle-suspending. */
@Component({
  selector: 'ds-keep-awake-toggle',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TooltipDirective, TranslateModule],
  template: `
    <button type="button"
            [class.on]="enabled()"
            [attr.aria-pressed]="enabled()"
            [attr.aria-label]="(enabled() ? 'statusbar.keep_awake_on' : 'statusbar.keep_awake_off') | translate"
            [dvTooltip]="(enabled() ? 'statusbar.keep_awake_on' : 'statusbar.keep_awake_off') | translate"
            (click)="toggle()">
      <dv-icon class="ic" [icon]="LucideCoffee" size="sm" />
    </button>
  `,
  styles: `
    :host { display: inline-flex; }
    button {
      display: inline-flex;
      align-items: center;
      background: none;
      border: 0;
      padding: 0.0625rem 0.25rem;
      margin: 0 -0.25rem;
      border-radius: 0.25rem;
      color: var(--dv-dim);
      cursor: pointer;
    }
    button:hover { background: var(--dv-hover, rgba(255, 255, 255, 0.08)); }
    button.on { color: var(--dv-acc); }
    .ic { width: 0.6875rem; height: 0.6875rem; }
  `,
})
export class KeepAwakeToggleComponent {
  private readonly api = inject(ElectronApiService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  readonly LucideCoffee = LucideCoffee;

  private readonly status = signal<KeepAwakeStatus | null>(null);
  readonly enabled = () => this.status()?.enabled ?? false;

  constructor() {
    this.api.onKeepAwakeChanged((s) => this.status.set(s));
    void this.api.keepAwakeGet().then((s) => this.status.set(s));
  }

  async toggle(): Promise<void> {
    const next = await this.api.keepAwakeSet(!this.enabled());
    this.status.set(next);
    if (next.enabled) {
      this.toast.dismissTag(TOAST_TAG);
      return;
    }
    const warning = keepAwakeWarning(next);
    if (warning) {
      this.toast.show(this.translate.instant(`statusbar.keep_awake_warn_${warning}`), {
        kind: 'warning',
        durationMs: 10_000,
        tag: TOAST_TAG,
      });
    }
  }
}
