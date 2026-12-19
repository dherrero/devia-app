import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { RoutineSessionBadgeComponent } from './routine-session-badge.component';

describe('RoutineSessionBadgeComponent (S-86)', () => {
  let fixture: ComponentFixture<RoutineSessionBadgeComponent>;
  const badge = (): HTMLElement | null =>
    (fixture.nativeElement as HTMLElement).querySelector('[data-testid="routine-session-badge"]');

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [RoutineSessionBadgeComponent, TranslateModule.forRoot()] }).compileComponents();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('en', { routines: { session_badge: 'Routine session: {{name}}' } });
    t.use('en');
    fixture = TestBed.createComponent(RoutineSessionBadgeComponent);
  });

  it('shows the routines icon with the routine name for a routine session', () => {
    fixture.componentRef.setInput('routine', { id: 'r1', name: 'Nightly review' });
    fixture.detectChanges();
    expect(badge()).not.toBeNull();
    expect(badge()?.getAttribute('aria-label')).toBe('Routine session: Nightly review');
    expect(badge()?.getAttribute('title')).toBe('Routine session: Nightly review');
    expect(badge()?.querySelector('dv-icon')).not.toBeNull();
  });

  it('shows nothing for an ordinary session', () => {
    fixture.componentRef.setInput('routine', undefined);
    fixture.detectChanges();
    expect(badge()).toBeNull();
  });
});
