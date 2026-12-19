import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ButtonComponent, DialogRef, IconComponent, SpinnerComponent } from '@devia/ui';
import { LucideRefreshCw, LucideX } from '@lucide/angular';
import { TranslateModule } from '@ngx-translate/core';
import type { UpdateStatus } from '../../../../shared/domain/update';
import { UpdateCheckService } from '../../core/services/update-check.service';

type UpdateView = 'idle' | 'checking' | 'up_to_date' | 'downloading' | 'ready' | 'error' | 'dev';

/** Classic desktop "Check for updates" dialog; renders the shared UpdateCheckService state. */
@Component({
  selector: 'ds-update-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, IconComponent, SpinnerComponent, TranslateModule],
  templateUrl: './update-dialog.component.html',
  styleUrl: './update-dialog.component.scss',
})
export class UpdateDialogComponent {
  readonly ref = inject(DialogRef, { optional: true });
  readonly updates = inject(UpdateCheckService);
  readonly LucideRefreshCw = LucideRefreshCw;
  readonly LucideX = LucideX;

  readonly view = computed<UpdateView>(() => {
    const s = this.updates.status();
    if (s === null) return 'idle';
    if (s === 'dev') return 'dev';
    switch (s.state) {
      case 'not-available': return 'up_to_date';
      case 'available':
      case 'downloading': return 'downloading';
      case 'downloaded': return 'ready';
      case 'error': return 'error';
      default: return 'checking';
    }
  });

  readonly info = computed<Partial<UpdateStatus>>(() => {
    const s = this.updates.status();
    return s === null || s === 'dev' ? {} : s;
  });

  install(): void {
    this.updates.install();
    this.ref?.close();
  }

  close(): void {
    this.ref?.close();
  }
}
