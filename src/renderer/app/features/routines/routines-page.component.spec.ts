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

  const el = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const q = (id: string): Element | null => el().querySelector(`[data-testid="${id}"]`);

  beforeEach(async () => {
    activeProject.set('proj-a');
    projectRoutines.set([]);
    loaded.set(true);
    selected.set(null);
    await TestBed.configureTestingModule({
      imports: [RoutinesPageComponent, TranslateModule.forRoot()],
      providers: [
        { provide: Router, useValue: { navigateByUrl: vi.fn() } },
        {
          provide: RoutinesStateService,
          useValue: {
            activeProject, projectRoutines, loaded, selected,
            selectedId: signal<string | null>(null), runs: signal([]),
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

  it('an active routine has no chip and Run now is enabled', () => {
    const active = routine('a');
    projectRoutines.set([active]);
    selected.set(active);
    fixture.detectChanges();
    expect(q('rp-paused-chip')).toBeNull();
    expect(q('rp-run-now')?.querySelector('button')?.disabled).toBe(false);
  });

  it('a project switch closes an open form', () => {
    fixture.componentInstance.newRoutine();
    expect(fixture.componentInstance.pane()).toBe('form');
    activeProject.set('proj-b');
    fixture.detectChanges();
    expect(fixture.componentInstance.pane()).toBe('detail');
  });
});
