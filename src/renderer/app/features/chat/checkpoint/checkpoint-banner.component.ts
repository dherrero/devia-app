import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { ButtonComponent } from '@devia/ui';
import { TranslateModule } from '@ngx-translate/core';

import type { CheckpointSuggestion } from '../../../../../shared/domain/checkpoint';

/**
 * A clean-cut suggestion above the composer (S-70). Presentational: the chat
 * panel owns what "continue in a fresh session" does, because only it knows the
 * pane's run identity.
 */
@Component({
  selector: 'ds-checkpoint-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, TranslateModule],
  templateUrl: './checkpoint-banner.component.html',
  styleUrl: './checkpoint-banner.component.scss',
})
export class CheckpointBannerComponent {
  readonly suggestion = input.required<CheckpointSuggestion>();
  readonly continueFresh = output<void>();
  readonly dismissed = output<void>();

  readonly messageKey = computed(() =>
    this.suggestion().boundary === 'spec_done' ? 'chat.checkpoint.spec_done' : 'chat.checkpoint.task_closed',
  );

  readonly messageParams = computed((): Record<string, string | number> => {
    const s = this.suggestion();
    if (s.boundary === 'spec_done') return { spec: s.specId };
    return { task: s.taskId ?? '', percent: s.contextPercent ?? 0 };
  });
}
