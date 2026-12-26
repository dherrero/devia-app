import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DialogService } from '@devia/ui';
import { ElectronApiService } from '../../../core/services/electron-api.service';
import { ToastService } from '../../../core/services/toast.service';
import { SnapshotHistoryComponent } from './snapshot-history.component';

const ROW = { id: 's1', feature: 'mcp' as const, reason: 'r', createdAt: 1, fileCount: 1, pinned: false };
const clean = { restored: ['a'], drift: [], failed: [] };
const drifted = { restored: [], drift: [{ path: 'a', currentSha256: '1', snapshotSha256: '2' }], failed: [] };

function build(answers: boolean[], results: unknown[]) {
  const api = {
    snapshotList: vi.fn(async () => []),
    snapshotRestore: vi.fn(async () => results.shift()),
  };
  const dialogs = { confirm: vi.fn(() => of(answers.shift())) };
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot()],
    providers: [
      { provide: ElectronApiService, useValue: api },
      { provide: DialogService, useValue: dialogs },
      { provide: ToastService, useValue: { show: vi.fn() } },
    ],
  });
  const component = TestBed.runInInjectionContext(() => new SnapshotHistoryComponent());
  return { component, api, dialogs };
}

describe('SnapshotHistoryComponent restore (S-108 Z2-6)', () => {
  it('does nothing unless the user confirms', async () => {
    const { component, api } = build([false], []);
    await component.restore(ROW);
    expect(api.snapshotRestore).not.toHaveBeenCalled();
  });

  it('restores keeping changed files, and overwrites them only after a second confirmation', async () => {
    const { component, api } = build([true, true], [drifted, clean]);
    await component.restore(ROW);
    expect(api.snapshotRestore.mock.calls).toEqual([
      ['mcp', 's1', { safe: true }],
      ['mcp', 's1', { safe: false }],
    ]);
  });

  it('keeps changed files when the second confirmation is refused', async () => {
    const { component, api } = build([true, false], [drifted]);
    await component.restore(ROW);
    expect(api.snapshotRestore).toHaveBeenCalledTimes(1);
  });
});
