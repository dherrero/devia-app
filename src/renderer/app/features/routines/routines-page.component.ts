import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, IconComponent, ToggleComponent, TooltipDirective } from '@devia/ui';
import { LucideCalendarClock, LucideX } from '@lucide/angular';
import type { Routine, RoutineSchedule } from '../../../../shared/domain/routine';
import { RoutineFormComponent } from './components/routine-form/routine-form.component';
import { RoutinesStateService } from './services/routines-state.service';

type Pane = 'detail' | 'form';

/** Routines screen (S-86), routed full-screen like the Kanban board and the code graph. */
@Component({
  selector: 'ds-routines-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, ButtonComponent, IconComponent, ToggleComponent, TooltipDirective, TranslateModule, RoutineFormComponent],
  templateUrl: './routines-page.component.html',
  styleUrl: './routines-page.component.scss',
})
export default class RoutinesPageComponent {
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  readonly routines = inject(RoutinesStateService);

  readonly LucideCalendarClock = LucideCalendarClock;
  readonly LucideX = LucideX;

  readonly pane = signal<Pane>('detail');
  /** True while the form creates a new routine (no routine selected for editing). */
  readonly creating = signal(false);
  readonly notice = signal<string | null>(null);
  /** Bumped when a toggle change is refused, so the list is rebuilt and every switch shows the stored state. */
  readonly toggleEpoch = signal(0);

  /** The active project: the panel only ever shows and creates routines for it. */
  readonly project = this.routines.activeProject;

  constructor() {
    // A project switch closes whatever was open: nothing of the previous project stays on screen.
    effect(() => {
      this.project();
      untracked(() => {
        this.pane.set('detail');
        this.creating.set(false);
        this.notice.set(null);
      });
    });
  }

  readonly editTarget = computed(() => (this.creating() ? null : this.routines.selected()));

  back(): void {
    void this.router.navigateByUrl('/');
  }

  newRoutine(): void {
    this.creating.set(true);
    this.pane.set('form');
    this.notice.set(null);
  }

  edit(): void {
    this.creating.set(false);
    this.pane.set('form');
    this.notice.set(null);
  }

  async select(id: string): Promise<void> {
    this.pane.set('detail');
    this.creating.set(false);
    this.notice.set(null);
    await this.routines.select(id);
  }

  formDone(): void {
    this.pane.set('detail');
    this.creating.set(false);
  }

  async toggle(r: Routine): Promise<void> {
    this.notice.set(null);
    try {
      await this.routines.setEnabled(r.id, !r.enabled);
    } catch (e) {
      this.toggleEpoch.update((n) => n + 1);
      this.notice.set((e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, ''));
    }
  }

  async runNow(r: Routine): Promise<void> {
    const res = await this.routines.runNow(r.id);
    this.notice.set(res.ok ? null : this.translate.instant(`routines.run_refused.${res.reason ?? 'busy'}`));
  }

  async remove(r: Routine): Promise<void> {
    await this.routines.remove(r.id);
    this.pane.set('detail');
  }

  scheduleSummary(s: RoutineSchedule): string {
    const t = (key: string, params?: object): string => this.translate.instant(key, params);
    switch (s.kind) {
      case 'once': return t('routines.summary.once', { at: new Date(s.at).toLocaleString() });
      case 'daily': return t('routines.summary.daily', { time: s.time });
      case 'weekly':
        return t('routines.summary.weekly', {
          days: s.days.map((d) => t(`routines.day.${d}`)).join(', '),
          time: s.time,
        });
      case 'interval': return t('routines.summary.interval', { hours: s.everyHours });
      case 'cron': return s.expr;
    }
  }

  /** Only https links from the PR step are rendered as links. */
  isHttpsUrl(url: string | undefined): url is string {
    return typeof url === 'string' && url.startsWith('https://');
  }

  formatDate(ms: number | null | undefined): string {
    return ms ? new Date(ms).toLocaleString() : '—';
  }
}
