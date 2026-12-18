import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { RoutinesStateService } from '../../services/routines-state.service';
import { RoutinesBadgeComponent } from './routines-badge.component';

describe('RoutinesBadgeComponent', () => {
  let fixture: ComponentFixture<RoutinesBadgeComponent>;
  const byProject = signal<ReadonlyMap<string, number>>(new Map([['a', 2], ['b', 0]]));
  const forActive = signal(3);

  const badge = (): HTMLElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector('[data-testid="routines-badge"]');

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [RoutinesBadgeComponent, TranslateModule.forRoot()],
      providers: [{ provide: RoutinesStateService, useValue: { activeCountByProject: byProject, activeCountForActive: forActive } }],
    }).compileComponents();
    fixture = TestBed.createComponent(RoutinesBadgeComponent);
  });

  it('shows the active-routine count of the given project', () => {
    fixture.componentRef.setInput('project', 'a');
    fixture.detectChanges();
    expect(badge()?.textContent?.trim()).toBe('2');
  });

  it('shows nothing for a project with 0 or unknown', () => {
    fixture.componentRef.setInput('project', 'b');
    fixture.detectChanges();
    expect(badge()).toBeNull();
    fixture.componentRef.setInput('project', 'zzz');
    fixture.detectChanges();
    expect(badge()).toBeNull();
  });

  it('project null follows the active project count', () => {
    fixture.detectChanges();
    expect(badge()?.textContent?.trim()).toBe('3');
    forActive.set(0);
    fixture.detectChanges();
    expect(badge()).toBeNull();
    forActive.set(3);
  });

  it('corner pins the host with the rb-corner class (rail icon); inline otherwise', () => {
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).classList.contains('rb-corner')).toBe(false);
    fixture.componentRef.setInput('corner', true);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).classList.contains('rb-corner')).toBe(true);
  });
});
