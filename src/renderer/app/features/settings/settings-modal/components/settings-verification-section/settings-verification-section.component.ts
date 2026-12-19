import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonComponent, ButtonToggleGroupComponent } from '@devia/ui';
import { TranslateModule } from '@ngx-translate/core';

import type { VerificationMode } from '../../../../../../../shared/domain/verification';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { configFromRows, rowsFromConfig, type VerificationRow } from './verification-rows';

export type VerificationSaveStatus = 'idle' | 'saved' | 'command_required' | 'error';

/**
 * Settings › Devia Method › Verification (S-68). The commands that
 * `kanban_verify_task` runs; only the user can edit them. Applied on Save,
 * through its own IPC, because the next agent run reads them from disk.
 */
@Component({
  selector: 'ds-settings-verification-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, ButtonToggleGroupComponent, FormsModule, TranslateModule],
  templateUrl: './settings-verification-section.component.html',
  styleUrl: './settings-verification-section.component.scss',
})
export class SettingsVerificationSectionComponent {
  readonly project = input('');

  private readonly api = inject(ElectronApiService);

  readonly mode = signal<VerificationMode>('warn');
  readonly rows = signal<VerificationRow[]>([]);
  readonly status = signal<VerificationSaveStatus>('idle');
  readonly modeItems = [
    { id: 'warn', label: 'warn' },
    { id: 'block', label: 'block' },
  ];

  constructor() {
    effect(() => {
      const project = this.project();
      if (project) void this.load(project);
    });
  }

  private async load(project: string): Promise<void> {
    const { mode, rows } = rowsFromConfig(await this.api.getVerification(project));
    this.mode.set(mode);
    this.rows.set(rows);
    this.status.set('idle');
  }

  setMode(mode: VerificationMode): void {
    this.mode.set(mode);
    this.status.set('idle');
  }

  addRow(): void {
    this.rows.update((r) => [...r, { id: '', label: '', command: '', argsText: '' }]);
    this.status.set('idle');
  }

  removeRow(index: number): void {
    this.rows.update((r) => r.filter((_, i) => i !== index));
    this.status.set('idle');
  }

  updateRow(index: number, patch: Partial<VerificationRow>): void {
    this.rows.update((r) => r.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    this.status.set('idle');
  }

  async save(): Promise<void> {
    const { value, error } = configFromRows(this.mode(), this.rows());
    if (error) {
      this.status.set(error);
      return;
    }
    const res = await this.api.setVerification(this.project(), value);
    this.status.set(res.ok ? 'saved' : 'error');
  }
}
