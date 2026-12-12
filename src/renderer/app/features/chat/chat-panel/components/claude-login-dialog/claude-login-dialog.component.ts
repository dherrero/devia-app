import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonComponent, DialogRef, IconComponent, InputComponent } from '@devia/ui';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LucideKeyRound, LucideX } from '@lucide/angular';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { ToastService } from '../../../../../core/services/toast.service';

export type ClaudeLoginDialogResult = 'done' | 'cancelled';
type LoginState = 'starting' | 'waiting_code' | 'verifying' | 'error';

/**
 * Renews the expired Claude subscription login (S-80). Main runs `claude auth login`; the user
 * opens the URL on any device, authorises, and pastes the code the page shows.
 */
@Component({
  selector: 'ds-claude-login-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, FormsModule, IconComponent, InputComponent, TranslateModule],
  templateUrl: './claude-login-dialog.component.html',
  styleUrl: './claude-login-dialog.component.scss',
})
export class ClaudeLoginDialogComponent implements OnInit, OnDestroy {
  private readonly api = inject(ElectronApiService);
  private readonly toast = inject(ToastService);
  private readonly translate = inject(TranslateService);
  private readonly ref = inject<DialogRef<ClaudeLoginDialogResult>>(DialogRef, { optional: true });
  readonly LucideKeyRound = LucideKeyRound;
  readonly LucideX = LucideX;

  readonly state = signal<LoginState>('starting');
  readonly url = signal<string | null>(null);
  readonly code = signal('');
  readonly errorKey = signal<string | null>(null);
  readonly canSend = computed(() => this.state() === 'waiting_code' && this.code().trim().length > 0);

  /** The login this dialog started; main only lets the owner submit or cancel it. */
  private sessionId: string | null = null;
  /** Once the login is done there is nothing left in main to cancel. */
  private finished = false;

  ngOnInit(): void {
    void this.retry();
  }

  ngOnDestroy(): void {
    if (!this.finished && this.sessionId !== null) void this.api.claudeLoginCancel(this.sessionId);
  }

  async retry(): Promise<void> {
    this.state.set('starting');
    this.errorKey.set(null);
    this.code.set('');
    this.sessionId = null;
    const result = await this.api.claudeLoginStart();
    if (result.ok) {
      this.sessionId = result.sessionId;
      this.url.set(result.url);
      this.state.set('waiting_code');
    } else {
      this.fail(result.error);
    }
  }

  onCodeChange(value: string): void {
    this.code.set(value);
  }

  async submit(): Promise<void> {
    if (!this.canSend() || this.sessionId === null) return;
    this.state.set('verifying');
    const result = await this.api.claudeLoginSubmit(this.code().trim(), this.sessionId);
    if (result.ok) {
      this.finished = true;
      this.ref?.close('done');
    } else {
      this.fail(result.error);
    }
  }

  cancel(): void {
    this.ref?.close('cancelled');
  }

  async copyUrl(): Promise<void> {
    const url = this.url();
    if (url === null) return;
    try {
      await navigator.clipboard.writeText(url);
      this.toast.show(this.translate.instant('claude_login.copied'));
    } catch {
      /* clipboard unavailable: the URL stays visible and selectable */
    }
  }

  private fail(error: string): void {
    this.errorKey.set(`claude_login.errors.${error}`);
    this.state.set('error');
  }
}
