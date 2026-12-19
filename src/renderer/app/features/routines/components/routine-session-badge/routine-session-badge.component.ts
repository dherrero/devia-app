import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { IconComponent } from '@devia/ui';
import { LucideCalendarClock } from '@lucide/angular';

/**
 * The routines icon on a session card (S-86): marks a session produced by a routine run.
 * It sits at the far right of the card's second row. Renders nothing for an ordinary session.
 */
@Component({
  selector: 'ds-routine-session-badge',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TranslateModule],
  template: `
    @if (routine(); as r) {
      <span class="rsb"
            data-testid="routine-session-badge"
            role="img"
            [title]="'routines.session_badge' | translate: { name: r.name }"
            [attr.aria-label]="'routines.session_badge' | translate: { name: r.name }">
        <dv-icon [icon]="LucideCalendarClock" size="sm" />
      </span>
    }
  `,
  styles: [`
    :host { margin-left: auto; display: inline-flex; align-items: center; }
    .rsb { display: inline-flex; align-items: center; color: var(--dv-acc); }
  `],
})
export class RoutineSessionBadgeComponent {
  readonly routine = input<{ id: string; name: string } | undefined>(undefined);
  readonly LucideCalendarClock = LucideCalendarClock;
}
