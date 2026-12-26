import { Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { UpdateStatus } from '../../../../shared/domain/update';
import { TranslateService } from '@ngx-translate/core';
import { EditorTabsService } from '../../features/file-editor/editor-tabs.service';
import { ElectronApiService } from './electron-api.service';
import { ToastService } from './toast.service';

/** What the update dialog renders. `'dev'` = this build has no updater;
 *  `null` = nothing checked yet. */
export type UpdateCheckStatus = UpdateStatus | 'dev' | null;

/**
 * Single subscriber to the updater's status events. Feeds both the automatic
 * toast (via {@link events$}) and the manual "Check for updates" dialog
 * (via {@link status}).
 */
@Injectable({ providedIn: 'root' })
export class UpdateCheckService {
  /** How long a check may stay silent before it is reported as an error. */
  static readonly CHECK_TIMEOUT_MS = 30_000;

  private readonly api = inject(ElectronApiService);
  private readonly editorTabs = inject(EditorTabsService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly _status = signal<UpdateCheckStatus>(null);
  private lastEvent: UpdateStatus | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly status = this._status.asReadonly();
  readonly events$ = new Subject<UpdateStatus>();

  constructor() {
    this.api.onUpdateStatus((s) => this.onEvent(s));
  }

  async check(): Promise<void> {
    const current = this._status();
    if (current !== null && current !== 'dev' && current.state === 'checking') return;

    if (this.lastEvent?.state === 'downloaded') {
      this._status.set(this.lastEvent);
      return;
    }

    this._status.set({ state: 'checking' });
    this.startTimer();
    try {
      const { packaged } = await this.api.checkUpdate();
      if (!packaged) {
        this.clearTimer();
        this._status.set('dev');
      }
    } catch {
      this.fail();
    }
  }

  install(): void {
    // On Windows and Linux the installer starts before the app asks about unsaved files.
    if (this.editorTabs.hasUnsaved()) {
      this.toast.show(this.translate.instant('toasts.update_blocked_unsaved') as string, { kind: 'warning', durationMs: 12_000 });
      return;
    }
    void this.api.installUpdate();
  }

  reset(): void {
    this.clearTimer();
    this._status.set(null);
  }

  private onEvent(s: UpdateStatus): void {
    this.lastEvent = s;
    if (s.state !== 'checking') this.clearTimer();
    this._status.set(s);
    this.events$.next(s);
  }

  private startTimer(): void {
    this.clearTimer();
    this.timer = setTimeout(() => this.fail(), UpdateCheckService.CHECK_TIMEOUT_MS);
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private fail(): void {
    this.clearTimer();
    this._status.set({ state: 'error', error: 'timeout' });
  }
}
