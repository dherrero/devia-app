import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DIALOG_DATA, DialogService } from '@devia/ui';

import { ElectronApiService } from '../../core/services/electron-api.service';
import { ProjectAssetsService } from '../../core/services/project-assets.service';
import { ToastService } from '../../core/services/toast.service';
import type { AuditFinding } from '../../../../shared/domain/install-audit';
import { SkillsModalComponent } from './skills-modal.component';

const severe: AuditFinding = { id: 'skill:download-exec:run.sh', ruleId: 'download-exec', level: 'severe', subject: 'skill', where: 'run.sh' };
const warn: AuditFinding = { id: 'skill:prompt-injection:SKILL.md', ruleId: 'prompt-injection', level: 'warn', subject: 'skill', where: 'SKILL.md' };
const info: AuditFinding = { id: 'skill:inventory:files:1 scripts:0', ruleId: 'inventory', level: 'info', subject: 'skill', where: 'files:1 scripts:0' };

describe('SkillsModalComponent - install audit (S-72)', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let component: SkillsModalComponent;

  beforeEach(() => {
    api = {
      listSkills: vi.fn().mockResolvedValue({ project: [], global: [] }),
      auditSkills: vi.fn(),
      installSkills: vi.fn().mockResolvedValue({ ok: true, code: 0, output: [] }),
      discoverSkills: vi.fn(),
      cancelSkillDiscovery: vi.fn().mockResolvedValue({ ok: true }),
      skillRegistryRefresh: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: api },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: DialogService, useValue: {} },
        { provide: ProjectAssetsService, useValue: { refreshSkills: vi.fn() } },
        { provide: DIALOG_DATA, useValue: { project: 'proj' } },
      ],
    });
    component = TestBed.createComponent(SkillsModalComponent).componentInstance;
    // A discovery is already in hand: this is the picker step.
    (component as unknown as { discoveryId: string }).discoveryId = 'd1';
    component.selectedAgents.set(['claude']);
    component.installSource.set('owner/repo');
  });

  const start = async (names: string[]): Promise<void> => {
    await (component as unknown as { startInstall(n: string[]): Promise<void> }).startInstall(names);
  };

  it('installs straight away when the scan finds nothing beyond info', async () => {
    api['auditSkills']!.mockResolvedValue({ ok: true, skills: [{ name: 'a', findings: [info] }] });
    await start(['a']);
    expect(api['installSkills']).toHaveBeenCalledTimes(1);
    expect(api['installSkills']!.mock.calls[0]![0].acknowledged).toBeUndefined();
    expect(component.stage()).not.toBe('review');
  });

  it('a warning stops at the review step and nothing is installed yet', async () => {
    api['auditSkills']!.mockResolvedValue({ ok: true, skills: [{ name: 'a', findings: [warn, info] }] });
    await start(['a']);
    expect(component.stage()).toBe('review');
    expect(api['installSkills']).not.toHaveBeenCalled();
    expect(component.canConfirmReview()).toBe(true);
  });

  it('a serious finding blocks the confirm button until it is ticked, then sends exactly its id', async () => {
    api['auditSkills']!.mockResolvedValue({ ok: true, skills: [{ name: 'a', findings: [severe, warn] }] });
    await start(['a']);
    expect(component.canConfirmReview()).toBe(false);
    component.confirmReview();
    expect(api['installSkills']).not.toHaveBeenCalled();
    component.reviewAcknowledged.set(new Set([severe.id]));
    expect(component.canConfirmReview()).toBe(true);
    component.confirmReview();
    await Promise.resolve();
    expect(api['installSkills']!.mock.calls[0]![0].acknowledged).toEqual([severe.id]);
  });

  it('going back from the review returns to the picker without installing', async () => {
    api['auditSkills']!.mockResolvedValue({ ok: true, skills: [{ name: 'a', findings: [severe] }] });
    await start(['a']);
    component.cancelReview();
    expect(component.stage()).toBe('pick');
    expect(api['installSkills']).not.toHaveBeenCalled();
  });

  it('when main refuses the install it shows the findings instead of a bare error', async () => {
    api['auditSkills']!.mockRejectedValue(new Error('offline'));
    api['installSkills']!.mockResolvedValue({ ok: false, code: -1, output: [], blocked: true, findings: [severe], error: 'blocked' });
    await start(['a']);
    expect(component.stage()).toBe('review');
    expect(component.reviewBlocked()).toBe(true);
    expect(component.errorMessage()).toBeNull();
  });
});
