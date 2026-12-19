import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { RoutinesStateService } from '../../services/routines-state.service';

/**
 * Number of ACTIVE routines of a project (S-86); renders nothing at 0.
 * `project` null means the active project. `corner` pins it to the top-right
 * of a positioned parent (the rail icon, its only place: the left sidebar rows
 * do not show it); otherwise it sits inline.
 */
@Component({
  selector: 'ds-routines-badge',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslateModule],
  host: { '[class.rb-corner]': 'corner()' },
  template: `
    @if (count(); as n) {
      <span class="rb" data-testid="routines-badge"
            [title]="'routines.badge_tooltip' | translate: { count: n }">{{ n }}</span>
    }
  `,
  styles: [`
    :host { display: contents; }
    .rb {
      min-width: 0.9375rem; height: 0.9375rem; padding: 0 0.1875rem; box-sizing: border-box;
      display: inline-grid; place-items: center; flex: 0 0 auto;
      border-radius: var(--dv-r-pill); background: var(--dv-acc); color: var(--dv-acc-fg);
      font-size: 0.5625rem; font-weight: 700; line-height: 1;
    }
    :host(.rb-corner) .rb { position: absolute; top: -0.0625rem; right: -0.0625rem; pointer-events: none; }
  `],
})
export class RoutinesBadgeComponent {
  private readonly routines = inject(RoutinesStateService);

  readonly project = input<string | null>(null);
  readonly corner = input(false);

  readonly count = computed(() => {
    const p = this.project();
    return p === null ? this.routines.activeCountForActive() : (this.routines.activeCountByProject().get(p) ?? 0);
  });
}
