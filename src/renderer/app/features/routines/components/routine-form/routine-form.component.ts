import {
  ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { ButtonComponent } from '@devia/ui';
import type {
  Routine, RoutineAction, RoutineSaveInput, RoutineSchedule,
} from '../../../../../../shared/domain/routine';
import { nextRunAfter, validateSchedule } from '../../../../../../shared/domain/routine-schedule';
import { ElectronApiService } from '../../../../core/services/electron-api.service';
import { RoutinesStateService } from '../../services/routines-state.service';

type ScheduleKind = RoutineSchedule['kind'];
type ActionKind = RoutineAction['kind'];

/** `YYYY-MM-DDTHH:mm` in local time, the format of `<input type="datetime-local">`. */
function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Create / edit form of one routine (S-86). */
@Component({
  selector: 'ds-routine-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, TranslateModule],
  templateUrl: './routine-form.component.html',
  styleUrl: './routine-form.component.scss',
})
export class RoutineFormComponent {
  private readonly api = inject(ElectronApiService);
  private readonly state = inject(RoutinesStateService);

  /** The routine being edited; null creates a new one. */
  readonly routine = input<Routine | null>(null);
  /** The active project: a routine always belongs to it (no project picker). */
  readonly project = input.required<string>();
  readonly saved = output<void>();
  readonly cancelled = output<void>();

  readonly days = [0, 1, 2, 3, 4, 5, 6];

  readonly name = signal('');
  readonly actionKind = signal<ActionKind>('prompt');
  readonly promptText = signal('');
  readonly specId = signal('');
  readonly scheduleKind = signal<ScheduleKind>('daily');
  readonly time = signal('09:00');
  readonly weekDays = signal<number[]>([1, 2, 3, 4, 5]);
  readonly everyHours = signal(6);
  readonly cron = signal('0 9 * * 1-5');
  readonly onceAt = signal(toLocalInput(Date.now() + 3600_000));
  readonly agentId = signal('');
  readonly enabled = signal(true);
  /** Run in its own git worktree. New routines default to it; routines saved before the option keep running in the checkout. */
  readonly isolate = signal(true);
  /** With the worktree: open a PR and remove the worktree when the run finishes (done in code). */
  readonly openPr = signal(false);
  readonly yoloAck = signal(false);

  readonly specs = signal<Array<{ id: string; title: string }>>([]);
  readonly agents = signal<Array<{ id: string; name: string }>>([]);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);

  readonly editing = computed(() => this.routine() !== null);

  readonly schedule = computed<RoutineSchedule>(() => {
    switch (this.scheduleKind()) {
      case 'once': return { kind: 'once', at: Date.parse(this.onceAt()) };
      case 'daily': return { kind: 'daily', time: this.time() };
      case 'weekly': return { kind: 'weekly', days: this.weekDays(), time: this.time() };
      case 'interval': return { kind: 'interval', everyHours: this.everyHours() };
      case 'cron': return { kind: 'cron', expr: this.cron() };
    }
  });

  readonly scheduleError = computed(() => {
    const check = validateSchedule(this.schedule());
    return check.ok ? null : check.reason;
  });

  /** The next three occurrences, shown live under the schedule fields. */
  readonly preview = computed<number[]>(() => {
    if (this.scheduleError()) return [];
    const out: number[] = [];
    let at = Date.now();
    for (let i = 0; i < 3; i++) {
      const next = nextRunAfter(this.schedule(), at);
      if (next === null) break;
      out.push(next);
      at = next;
    }
    return out;
  });

  readonly valid = computed(
    () =>
      this.name().trim().length > 0 &&
      this.project().length > 0 &&
      this.scheduleError() === null &&
      (this.actionKind() === 'prompt' ? this.promptText().trim().length > 0 : this.specId().length > 0) &&
      (this.editing() || this.yoloAck()),
  );

  constructor() {
    void this.api.listAgents().then((list) =>
      this.agents.set(list.filter((a) => a.available).map((a) => ({ id: a.id, name: a.name }))),
    );

    // Load the form from the routine being edited (or reset it for a new one).
    effect(() => {
      const r = this.routine();
      untracked(() => this.load(r));
    });

    // The kanban action picks one of the project's specs.
    effect(() => {
      const project = this.project();
      const kind = this.actionKind();
      if (!project || kind !== 'kanban') return;
      void this.api.kanbanBoard(project).then((board) => {
        const list = board.specs.filter((s) => s.archivedAt === undefined).map((s) => ({ id: s.id, title: s.title }));
        this.specs.set(list);
        if (!list.some((s) => s.id === this.specId())) this.specId.set('');
      });
    });
  }

  private load(r: Routine | null): void {
    this.error.set(null);
    this.yoloAck.set(false);
    if (!r) {
      this.name.set('');
      this.actionKind.set('prompt');
      this.promptText.set('');
      this.specId.set('');
      this.agentId.set('');
      this.enabled.set(true);
      this.isolate.set(true);
      this.openPr.set(false);
      return;
    }
    this.name.set(r.name);
    this.agentId.set(r.agentId ?? '');
    this.enabled.set(r.enabled);
    this.isolate.set(r.isolate === true);
    this.openPr.set(r.isolate === true && r.openPr === true);
    this.actionKind.set(r.action.kind);
    if (r.action.kind === 'prompt') this.promptText.set(r.action.text);
    else this.specId.set(r.action.specId);
    const s = r.schedule;
    this.scheduleKind.set(s.kind);
    if (s.kind === 'daily' || s.kind === 'weekly') this.time.set(s.time);
    if (s.kind === 'weekly') this.weekDays.set([...s.days]);
    if (s.kind === 'interval') this.everyHours.set(s.everyHours);
    if (s.kind === 'cron') this.cron.set(s.expr);
    if (s.kind === 'once') this.onceAt.set(toLocalInput(s.at));
  }

  /** Unchecking the worktree also clears "open a PR": it only makes sense inside a worktree. */
  setIsolate(on: boolean): void {
    this.isolate.set(on);
    if (!on) this.openPr.set(false);
  }

  toggleDay(day: number): void {
    const cur = this.weekDays();
    this.weekDays.set(cur.includes(day) ? cur.filter((d) => d !== day) : [...cur, day].sort());
  }

  numberOf(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }

  valueOf(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
  }

  checkedOf(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  formatDate(ms: number): string {
    return new Date(ms).toLocaleString();
  }

  async submit(): Promise<void> {
    if (!this.valid() || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    const action: RoutineAction =
      this.actionKind() === 'prompt'
        ? { kind: 'prompt', text: this.promptText().trim() }
        : { kind: 'kanban', specId: this.specId() };
    const current = this.routine();
    const input: RoutineSaveInput = {
      ...(current ? { id: current.id } : {}),
      name: this.name().trim(),
      project: this.project(),
      schedule: this.schedule(),
      action,
      ...(this.agentId() ? { agentId: this.agentId() } : {}),
      isolate: this.isolate(),
      ...(this.isolate() && this.openPr() ? { openPr: true } : {}),
      enabled: this.enabled(),
    };
    try {
      await this.state.save(input);
      this.saved.emit();
    } catch (e) {
      // Electron prefixes rejected invokes with "Error invoking remote method '…': Error: ".
      this.error.set((e instanceof Error ? e.message : String(e)).replace(/^.*?Error: /, ''));
    } finally {
      this.saving.set(false);
    }
  }
}
