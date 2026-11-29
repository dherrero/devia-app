/** T-681 — a queued system prompt shows what the chat will show, not the internal English prompt. */
import { describe, it, expect } from 'vitest';
import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { QueuePanelComponent } from './queue-panel.component';
import { QueueService } from './services/queue.service';
import { AppStateService } from '../../../core/services/app-state.service';

describe('QueuePanelComponent (T-681)', () => {
  it('shows displayText for a queued system prompt and the plain text otherwise', () => {
    const view = signal({
      paused: false,
      items: [
        { id: 'a', text: 'The user approved this plan and Devia switched to apply mode. Execute it now.\n\n## Plan', displayText: 'Ejecuta el plan aprobado: Plan', createdAt: 1 },
        { id: 'b', text: 'arregla el bug', createdAt: 2 },
      ],
    });
    TestBed.configureTestingModule({
      imports: [QueuePanelComponent, TranslateModule.forRoot()],
      providers: [
        { provide: AppStateService, useValue: { selectedProject: signal('/p') } },
        { provide: QueueService, useValue: { selector: () => ({ view: computed(() => view()) }), ensureHydrated: () => Promise.resolve() } },
      ],
    });
    const fixture = TestBed.createComponent(QueuePanelComponent);
    fixture.detectChanges();
    const bodies = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.body')).map((n) => n.textContent?.trim());
    expect(bodies).toEqual(['Ejecuta el plan aprobado: Plan', 'arregla el bug']);
  });
});
