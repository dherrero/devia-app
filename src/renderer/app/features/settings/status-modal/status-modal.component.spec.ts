/**
 * T-634 — the Status modal row must keep the project name readable. Layout itself
 * needs a browser; what a jsdom test can pin is that the full name is always
 * available (title) and the name/branch containers carry the shrink priorities.
 */
import { describe, it, expect } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { StatusModalComponent } from './status-modal.component';
import { ElectronApiService } from '../../../core/services/electron-api.service';

const LONG_BRANCH = 'feat/una-rama-con-nombre-muy-largo-que-se-come-todo-el-ancho';

describe('StatusModalComponent — project rows (T-634)', () => {
  it('renders the full project name (with a title) next to a very long branch', async () => {
    TestBed.configureTestingModule({
      imports: [StatusModalComponent, TranslateModule.forRoot()],
      providers: [{
        provide: ElectronApiService,
        useValue: {
          getStatus: () => Promise.resolve({
            runningCount: 0,
            projects: [{ name: 'tienda-qa', isRunning: false, newSession: true, git: { branch: LONG_BRANCH, dirty: true } }],
          }),
        },
      }],
    });
    const fixture = TestBed.createComponent(StatusModalComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const name = el.querySelector('.project-name') as HTMLElement;
    expect(name.textContent?.trim()).toBe('tienda-qa');
    expect(name.getAttribute('title')).toBe('tienda-qa');
    expect(el.querySelector('.project-row-left')).not.toBeNull();
    expect(el.querySelector('.git-ref')?.textContent).toContain('feat/una-rama');
  });
});
