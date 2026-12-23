import { Dialog } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonComponent, InputComponent, SelectComponent, ToggleComponent } from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { I18nService } from '../../../../../core/i18n/i18n.service';
import { SUPPORTED_LANGUAGES } from '../../../../../core/i18n/supported-languages';
import type { WorkspaceForm } from '../../models/settings-forms.model';
import {
  MAX_RETENTION_DAYS,
  MIN_RETENTION_DAYS,
  type SessionRetentionSettings,
} from '../../../../../../../shared/domain/session-retention';

@Component({
  selector: 'ds-settings-workspace-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, ButtonComponent, InputComponent, SelectComponent, ToggleComponent, TranslateModule],
  templateUrl: './settings-workspace-section.component.html',
  styleUrl: './settings-workspace-section.component.scss',
})
export class SettingsWorkspaceSectionComponent {
  readonly workspaceForm = model.required<WorkspaceForm>();
  readonly configPath = input('');
  /** S-104: startup cleanup of old sessions. */
  readonly retention = model.required<SessionRetentionSettings>();
  private daysBeforeEdit: number | null = null;
  /** The language chosen in the dialog (previewed live, persisted only by the dialog's Save). */
  readonly language = model.required<string>();

  private readonly api = inject(ElectronApiService);
  private readonly translate = inject(TranslateService);
  private readonly dialog = inject(Dialog);
  readonly i18n = inject(I18nService);

  readonly languages = SUPPORTED_LANGUAGES;

  updateWorkspaceForm<K extends keyof WorkspaceForm>(key: K, value: WorkspaceForm[K]): void {
    this.workspaceForm.update((form) => ({ ...form, [key]: value }));
  }

  setRetentionEnabled(enabled: boolean): void {
    this.retention.update((r) => ({ ...r, enabled }));
  }

  /** Remembers the value to restore if the field is left empty. */
  beginDaysEdit(): void {
    this.daysBeforeEdit = this.retention().days;
  }

  setRetentionDays(raw: string): void {
    this.daysBeforeEdit ??= this.retention().days;
    const typed = Number(raw);
    // Emptying the field must not keep a half-erased number: that would delete more.
    const days = raw.trim() === '' || !Number.isFinite(typed)
      ? this.daysBeforeEdit
      : Math.min(MAX_RETENTION_DAYS, Math.max(MIN_RETENTION_DAYS, Math.round(typed)));
    this.retention.update((r) => ({ ...r, days }));
  }

  async pickFolder(key: keyof WorkspaceForm) {
    const folder = await this.api.pickFolder({ title: this.translate.instant('modals.settings.dialog_title') });
    if (folder) this.workspaceForm.update((f) => ({ ...f, [key]: folder }));
  }

  /** #270 — open the config-snapshot history dialog. */
  openSnapshotHistory(): void {
    void import('../../../snapshot-history/snapshot-history.component').then(({ SnapshotHistoryComponent }) => {
      this.dialog.open(SnapshotHistoryComponent, {
        maxWidth: 'calc(100vw - 2rem)',
        maxHeight: 'calc(100vh - 2rem)',
        panelClass: 'dv-dialog-panel',
        backdropClass: 'dv-dialog-backdrop',
        autoFocus: 'first-tabbable',
        restoreFocus: true,
      });
    });
  }
}
