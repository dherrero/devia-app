import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ButtonComponent, DialogService, IconComponent } from '@devia/ui';
import { LucideTriangleAlert } from '@lucide/angular';
import { firstValueFrom } from 'rxjs';

import { buildOptimizeInstructionsPrompt } from '../../../../../../shared/domain/agent-instructions-prompt';
import type { AgentInstructionsHealth } from '../../../../../../shared/domain/agent-instructions';
import { AgentInstructionsHealthService } from '../../../../core/services/agent-instructions-health.service';
import { AppStateService } from '../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../core/services/electron-api.service';
import { ToastService } from '../../../../core/services/toast.service';
import { uiLocale } from '../../utils/locale';

/** S-116: oversized agent instructions, with a run that splits them into `docs/`. */
@Component({
  selector: 'ds-cg-memory-warning',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, IconComponent, TranslateModule],
  templateUrl: './memory-warning.component.html',
  styleUrl: './memory-warning.component.scss',
})
export class CodeGraphMemoryWarningComponent {
  private readonly health = inject(AgentInstructionsHealthService);
  private readonly appState = inject(AppStateService);
  private readonly api = inject(ElectronApiService);
  private readonly dialogs = inject(DialogService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);

  readonly LucideTriangleAlert = LucideTriangleAlert;
  readonly warning = this.health.warning;
  private readonly launching = signal(false);

  readonly disabled = computed(() => {
    const project = this.appState.selectedProject();
    return this.launching() || project === null || this.appState.isRunning(project);
  });

  format(n: number): string {
    return new Intl.NumberFormat(uiLocale(this.translate)).format(n);
  }

  async optimize(): Promise<void> {
    const project = this.appState.selectedProject();
    const warning = this.warning();
    if (!warning || project === null || this.disabled()) return;
    this.launching.set(true);
    try {
      if (await this.confirmed()) await this.launch(project, warning);
    } catch (err) {
      console.error('[code-graph] optimize instructions failed:', err);
      this.toast.show(this.translate.instant('codeGraph.memory_warning.failed'), { kind: 'error' });
    } finally {
      this.launching.set(false);
    }
  }

  private confirmed(): Promise<boolean | undefined> {
    return firstValueFrom(
      this.dialogs.confirm({
        title: this.translate.instant('codeGraph.memory_warning.dialog.title'),
        message: this.translate.instant('codeGraph.memory_warning.dialog.message'),
        confirmLabel: this.translate.instant('codeGraph.memory_warning.dialog.confirm'),
        cancelLabel: this.translate.instant('codeGraph.memory_warning.dialog.cancel'),
      }),
    );
  }

  /** A fresh session keeps the run cheap; the chat is where the user follows it. */
  private async launch(project: string, warning: AgentInstructionsHealth): Promise<void> {
    // The user may have switched project, or started a run, while the dialog was open.
    if (this.appState.selectedProject() !== project || this.appState.isRunning(project)) return;
    await this.api.resetSession(project);
    await this.appState.resetSessionLocal(project, project);
    this.appState.setRunMode(project, 'apply');
    await this.router.navigateByUrl('/');
    const prompt = buildOptimizeInstructionsPrompt(warning.file, uiLocale(this.translate) ?? 'en');
    const shown: string = this.translate.instant('codeGraph.memory_warning.request', { file: warning.file });
    const sent = await this.api.sendInstruction(project, prompt, [], 'apply', shown);
    // A queued run adds its own bubble when it is dispatched.
    if (!sent?.queued) this.appState.addMessage(project, { id: '', role: 'user', text: shown });
  }
}
