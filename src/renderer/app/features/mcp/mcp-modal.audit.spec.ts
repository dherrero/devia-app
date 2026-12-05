import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DIALOG_DATA, DialogService } from '@devia/ui';

import { ElectronApiService } from '../../core/services/electron-api.service';
import { ToastService } from '../../core/services/toast.service';
import type { AuditFinding } from '../../../../shared/domain/install-audit';
import { McpModalComponent } from './mcp-modal.component';
import { emptyForm } from './models/mcp-form.model';

const severe: AuditFinding = { id: 'mcp:secret-in-args:args[2]', ruleId: 'secret-in-args', level: 'severe', subject: 'mcp', where: 'args[2]' };
const warn: AuditFinding = { id: 'mcp:unpinned-package:args', ruleId: 'unpinned-package', level: 'warn', subject: 'mcp', where: 'args' };
const info: AuditFinding = { id: 'mcp:mcp-source:npm', ruleId: 'mcp-source', level: 'info', subject: 'mcp', where: 'npm' };

describe('McpModalComponent - install audit (S-72)', () => {
  let api: Record<string, ReturnType<typeof vi.fn>>;
  let component: McpModalComponent;

  beforeEach(() => {
    api = {
      mcpList: vi.fn().mockResolvedValue([]),
      onMcpListChanged: vi.fn().mockReturnValue(() => undefined),
      mcpAudit: vi.fn(),
      mcpInstall: vi.fn().mockResolvedValue({ ok: true, affectedFiles: [] }),
    };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: ElectronApiService, useValue: api },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: DialogService, useValue: {} },
        { provide: DIALOG_DATA, useValue: { projectPath: '' } },
      ],
    });
    component = TestBed.createComponent(McpModalComponent).componentInstance;
    component.form.set({ ...emptyForm(''), id: 'alpha', name: 'Alpha', command: 'npx', argsText: '-y alpha', agents: new Set(['claude']) });
  });

  it('installs straight away when the scan finds nothing beyond info', async () => {
    api['mcpAudit']!.mockResolvedValue({ ok: true, findings: [info] });
    await component.installCustom();
    expect(api['mcpInstall']).toHaveBeenCalledTimes(1);
    expect(component.review()).toBeNull();
  });

  it('a warning waits for the user and sends nothing yet', async () => {
    api['mcpAudit']!.mockResolvedValue({ ok: true, findings: [warn, info] });
    await component.installCustom();
    expect(component.review()).not.toBeNull();
    expect(api['mcpInstall']).not.toHaveBeenCalled();
    expect(component.installing()).toBe(false);
  });

  it('a serious finding needs its box ticked, then installs with exactly that id', async () => {
    api['mcpAudit']!.mockResolvedValue({ ok: true, findings: [severe] });
    await component.installCustom();
    expect(component.canConfirmReview()).toBe(false);
    component.reviewAcknowledged.set(new Set([severe.id]));
    expect(component.canConfirmReview()).toBe(true);
    component.confirmReview();
    await Promise.resolve();
    expect(api['mcpInstall']!.mock.calls[0]![0].acknowledged).toEqual([severe.id]);
  });

  it('going back keeps the form as it was', async () => {
    api['mcpAudit']!.mockResolvedValue({ ok: true, findings: [severe] });
    await component.installCustom();
    component.cancelReview();
    expect(component.review()).toBeNull();
    expect(component.form().id).toBe('alpha');
  });

  it('shows the findings when main blocks the install itself', async () => {
    api['mcpAudit']!.mockRejectedValue(new Error('x'));
    api['mcpInstall']!.mockResolvedValue({ ok: false, blocked: true, findings: [severe], affectedFiles: [], error: 'blocked' });
    await component.installCustom();
    expect(component.review()?.blocked).toBe(true);
  });
});
