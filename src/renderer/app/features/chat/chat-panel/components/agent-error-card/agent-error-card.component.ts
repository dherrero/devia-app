import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';
import { ButtonComponent, DialogService } from '@devia/ui';
import type { ErrorAction, UserFacingError } from '../../../../../../../shared/domain/user-facing-error';
import { agentErrorText } from '../../../../../core/utils/agent-error-text';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { KeyboardShortcutsService } from '../../../../../core/layout/keyboard-shortcuts.service';
import { ToastService } from '../../../../../core/services/toast.service';
import { ClaudeLoginDialogComponent, type ClaudeLoginDialogResult } from '../claude-login-dialog/claude-login-dialog.component';

function destinationKey(action: ErrorAction): string {
  switch (action.kind) {
    case 'login':
      return 'settings:execution';
    case 'open_settings':
      return `settings:${action.section ?? ''}`;
    default:
      return action.kind;
  }
}

/**
 * What an agent failure says to the user (S-54): what happened, the likely
 * cause, buttons for what to do, and the raw agent message folded away.
 */
@Component({
  selector: 'ds-agent-error-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, TranslateModule],
  templateUrl: './agent-error-card.component.html',
  styleUrl: './agent-error-card.component.scss',
})
export class AgentErrorCardComponent {
  readonly error = input.required<UserFacingError>();
  /** The "Retry" action: the chat panel owns re-sending the last turn. */
  readonly retry = output<void>();

  private readonly translate = inject(TranslateService);
  private readonly api = inject(ElectronApiService);
  private readonly shortcuts = inject(KeyboardShortcutsService);
  private readonly toast = inject(ToastService);
  private readonly dialog = inject(DialogService);

  readonly text = computed(() => agentErrorText(this.translate, this.error()));
  /** One button per destination: `login` and `open_settings › execution` open the
   *  same screen, so showing both is just a duplicate button (T-670). */
  readonly buttons = computed(() => {
    const seen = new Set<string>();
    return this.error().actions.filter((a) => {
      if (a.kind === 'copy_details') return false;
      const dest = destinationKey(a);
      if (seen.has(dest)) return false;
      seen.add(dest);
      return true;
    });
  });
  readonly canCopy = computed(() => this.error().actions.some((a) => a.kind === 'copy_details'));

  labelKey(action: ErrorAction): string {
    return `agent_error.actions.${action.kind}`;
  }

  async run(action: ErrorAction): Promise<void> {
    switch (action.kind) {
      case 'open_settings':
        this.shortcuts.openSettings(action.section);
        return;
      case 'login':
        if (action.agentId === 'claude' && this.error().code === 'login_expired') {
          await this.renewClaudeLogin();
          return;
        }
        this.shortcuts.openSettings('execution');
        return;
      case 'pick_model':
        this.shortcuts.openSettings('execution');
        return;
      case 'retry':
        this.retry.emit();
        return;
      case 'enable_auto_continue':
        await this.enableAutoContinue(action.agentId);
        return;
      case 'copy_details':
        await this.copy();
        return;
    }
  }

  private async renewClaudeLogin(): Promise<void> {
    const ref = this.dialog.open<ClaudeLoginDialogResult>(ClaudeLoginDialogComponent);
    const result = await firstValueFrom(ref.closed, { defaultValue: undefined });
    if ((result as unknown) === 'done') this.retry.emit();
  }

  async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.error().details);
      this.toast.show(this.translate.instant('agent_error.copied'));
    } catch {
      /* clipboard unavailable: the details stay visible in the card */
    }
  }

  private async enableAutoContinue(agentId: string): Promise<void> {
    const cfg = await this.api.getConfig();
    await this.api.setConfig({ autoContinueSessions: { ...(cfg.autoContinueSessions ?? {}), [agentId]: true } });
    this.toast.show(this.translate.instant('agent_error.auto_continue_enabled'));
  }
}
