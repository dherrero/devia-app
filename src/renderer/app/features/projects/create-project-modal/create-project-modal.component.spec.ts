/**
 * T-686 — creating a project whose name already exists used to close the dialog
 * and silently open the existing one. The form now says so and blocks Create.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { CreateProjectModalComponent } from './create-project-modal.component';
import { AppStateService } from '../../../core/services/app-state.service';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { KanbanStateService } from '../../kanban/services/kanban-state.service';

describe('CreateProjectModalComponent — duplicate name (T-686)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CreateProjectModalComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: AppStateService,
          useValue: { navPath: signal(''), projects: signal([{ name: 'tienda-qa', path: 'tienda-qa' }]), reloadProjects: vi.fn(), selectProject: vi.fn() },
        },
        {
          provide: ElectronApiService,
          useValue: { listBases: vi.fn().mockResolvedValue([]), onCloneOutput: vi.fn(), onCloneEnd: vi.fn(), newProject: vi.fn() },
        },
        { provide: KanbanStateService, useValue: {} },
      ],
    });
  });

  it('blocks Create and Magic for a name that already exists, whatever its case', () => {
    const c = TestBed.createComponent(CreateProjectModalComponent).componentInstance;
    c.onNameChange('Tienda-QA');
    c.intent.set('algo');
    expect(c.nameTaken()).toBe(true);
    expect(c.canCreate()).toBe(false);
    expect(c.canMagic()).toBe(false);
  });

  it('allows a name that is free', () => {
    const c = TestBed.createComponent(CreateProjectModalComponent).componentInstance;
    c.onNameChange('tienda-nueva');
    c.intent.set('algo');
    expect(c.nameTaken()).toBe(false);
    expect(c.canCreate()).toBe(true);
    expect(c.canMagic()).toBe(true);
  });
});
