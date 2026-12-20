import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Routine } from '../../../../shared/domain/routine';
import { RoutineFormComponent } from './components/routine-form/routine-form.component';
import RoutinesPageComponent from './routines-page.component';
import { RoutinesStateService } from './services/routines-state.service';

const routine = (id: string): Routine => ({
  id, name: id, project: 'proj-a',
  schedule: { kind: 'daily', time: '08:00' }, action: { kind: 'prompt', text: 'x' },
  enabled: true, createdAt: 0, nextRunAt: 1,
});

describe('RoutinesPageComponent (scoped to the active project)', () => {
  let fixture: ComponentFixture<RoutinesPageComponent>;
  const activeProject = signal<string | null>('proj-a');
  const projectRoutines = signal<Routine[]>([]);
  const loaded = signal(true);
  const selected = signal<Routine | null>(null);
  const selectedId = signal<string | null>(null);
  const runs = signal<unknown[]>([]);

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const q = (id: string): Element | null => el().querySelector(`[data-testid="${id}"]`);

  beforeEach(async () => {
    activeProject.set('proj-a');
    projectRoutines.set([]);
    loaded.set(true);
    selected.set(null);
    selectedId.set(null);
    runs.set([]);
    await TestBed.configureTestingModule({
      imports: [RoutinesPageComponent, TranslateModule.forRoot()],
      providers: [
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
        {
          provide: RoutinesStateService,
          useValue: {
            activeProject, projectRoutines, loaded, selected,
            selectedId, runs,
            select: vi.fn(), setEnabled: vi.fn(), runNow: vi.fn(), remove: vi.fn(),
          },
        },
      ],
    })
      .overrideComponent(RoutinesPageComponent, { remove: { imports: [RoutineFormComponent] }, add: { schemas: [] } })
      .compileComponents();
    fixture = TestBed.createComponent(RoutinesPageComponent);
    fixture.detectChanges();
  });

  it('shows the active project name in the header', () => {
    expect(q('rp-project')?.textContent).toContain('proj-a');
  });

  it('a project without routines shows the main-pane empty state with a create button', () => {
    expect(q('rp-empty')).not.toBeNull();
    expect(q('rp-empty-new')).not.toBeNull();
  });

  it('without an active project it says so and offers no creation', () => {
    activeProject.set(null);
    fixture.detectChanges();
    expect(q('rp-no-project')).not.toBeNull();
    expect(q('rp-new')).toBeNull();
    expect(q('rp-empty')).toBeNull();
  });

  it('lists only what the state exposes for the project', () => {
    projectRoutines.set([routine('a'), routine('b')]);
    fixture.detectChanges();
    expect(el().querySelectorAll('.rp-item')).toHaveLength(2);
    expect(q('rp-empty')).toBeNull();
  });

  it('a paused routine shows the Paused chip and cannot be run on demand', () => {
    const paused = { ...routine('p'), enabled: false };
    projectRoutines.set([paused]);
    selected.set(paused);
    fixture.detectChanges();
    expect(q('rp-paused-chip')).not.toBeNull();
    const runNow = q('rp-run-now');
    expect(runNow).not.toBeNull();
    expect(runNow?.querySelector('button')?.disabled).toBe(true);
  });

  it('shows the agent badge only when createdBy is agent (list and detail)', () => {
    const user = routine('u');
    const agent: Routine = { ...routine('a'), createdBy: 'agent' };
    projectRoutines.set([user, agent]);
    selected.set(agent);
    fixture.detectChanges();
    expect(el().querySelectorAll('[data-testid="rp-agent-chip"]')).toHaveLength(1);
    expect(q('rp-detail-agent-chip')).not.toBeNull();
    selected.set(user);
    fixture.detectChanges();
    expect(q('rp-detail-agent-chip')).toBeNull();
  });

  it('an active routine has no chip and Run now is enabled', () => {
    const active = routine('a');
    projectRoutines.set([active]);
    selected.set(active);
    fixture.detectChanges();
    expect(q('rp-paused-chip')).toBeNull();
    expect(q('rp-run-now')?.querySelector('button')?.disabled).toBe(false);
  });

  it('the selected routine is visibly marked (class + aria-current); the others are not', () => {
    const a = routine('a');
    const b = routine('b');
    projectRoutines.set([a, b]);
    selectedId.set('b');
    fixture.detectChanges();
    const items = Array.from(el().querySelectorAll('.rp-item'));
    expect(items).toHaveLength(2);
    expect(items[0]?.classList.contains('rp-item--active')).toBe(false);
    expect(items[1]?.classList.contains('rp-item--active')).toBe(true);
    expect(items[0]?.querySelector('.rp-item__main')?.getAttribute('aria-current')).toBeNull();
    expect(items[1]?.querySelector('.rp-item__main')?.getAttribute('aria-current')).toBe('true');
  });

  it('the enabled switch is the themed dv-toggle, not a native checkbox', () => {
    projectRoutines.set([routine('a')]);
    fixture.detectChanges();
    expect(q('rp-toggle')).not.toBeNull();
    expect(el().querySelector('.rp-item input[type="checkbox"]')).toBeNull();
  });

  it('an isolated routine shows the worktree chip in the list and the detail; a plain one does not', () => {
    const isolated = { ...routine('i'), isolate: true };
    projectRoutines.set([isolated, routine('plain')]);
    selected.set(isolated);
    selectedId.set('i');
    fixture.detectChanges();
    expect(el().querySelectorAll('[data-testid="rp-isolate-chip"]')).toHaveLength(1);
    expect(q('rp-detail-isolate')).not.toBeNull();
  });

  it('a run that kept its branch shows it in the history', () => {
    const r = routine('a');
    projectRoutines.set([r]);
    selected.set(r);
    selectedId.set('a');
    runs.set([{ id: 'x', routineId: 'a', trigger: 'schedule', startedAt: 1, status: 'completed', turns: 1, branch: 'devia/session-abc' }]);
    fixture.detectChanges();
    expect(q('rp-run-branch')?.textContent).toContain('devia/session-abc');
  });

  it('a routine that opens PRs shows the chip; a run that opened one links to it (https only)', () => {
    const r = { ...routine('p'), isolate: true, openPr: true };
    projectRoutines.set([r]);
    selected.set(r);
    selectedId.set('p');
    runs.set([
      { id: 'a', routineId: 'p', trigger: 'schedule', startedAt: 2, status: 'completed', turns: 1, prUrl: 'https://github.com/o/r/pull/7' },
      { id: 'b', routineId: 'p', trigger: 'schedule', startedAt: 1, status: 'completed', turns: 1, prUrl: 'javascript:alert(1)' },
    ]);
    fixture.detectChanges();
    expect(q('rp-pr-chip')).not.toBeNull();
    expect(q('rp-detail-pr')).not.toBeNull();
    const links = el().querySelectorAll('[data-testid="rp-run-pr"]');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toBe('https://github.com/o/r/pull/7');
    expect(links[0]?.getAttribute('rel')).toContain('noopener');
  });

  it('a project switch closes an open form', () => {
    fixture.componentInstance.newRoutine();
    expect(fixture.componentInstance.pane()).toBe('form');
    activeProject.set('proj-b');
    fixture.detectChanges();
    expect(fixture.componentInstance.pane()).toBe('detail');
  });
});
