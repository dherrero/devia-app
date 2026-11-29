import { ChangeDetectionStrategy, Component, computed, effect, inject, output, signal, untracked } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { LucideSparkles } from '@lucide/angular';
import { ButtonComponent, IconComponent } from '@devia/ui';
import type { StarterKitView } from '../../../../shared/domain/starter-kit';
import { AppStateService } from '../../core/services/app-state.service';
import { ElectronApiService } from '../../core/services/electron-api.service';

/**
 * First-run card for the bundled Devia Method kit (S-39). A fresh install has
 * the kit ON and is told so; an existing install is never switched silently
 * and is asked instead. Either answer marks the card as seen, once.
 */
@Component({
  selector: 'ds-starter-kit-intro',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, IconComponent, TranslateModule],
  templateUrl: './starter-kit-intro.component.html',
  styleUrl: './starter-kit-intro.component.scss',
})
export class StarterKitIntroComponent {
  readonly LucideSparkles = LucideSparkles;

  private readonly api = inject(ElectronApiService);
  private readonly state = inject(AppStateService);

  readonly details = output<void>();
  readonly view = signal<StarterKitView | null>(null);
  /**
   * T-666: while the mandatory workspace modal is up, the card would sit under its veil,
   * visible but not usable. It waits for a configured workspace.
   */
  readonly shown = computed(() => (this.state.config()?.hasWorkspace === true ? this.view() : null));

  constructor() {
    effect(() => {
      if (!this.state.appReady()) return;
      untracked(() => {
        void this.api.starterKitStatus().then((v) => {
          this.view.set(v.materialized && !v.introSeen ? v : null);
        }).catch(() => this.view.set(null));
      });
    });
  }

  async answer(enabled: boolean | null): Promise<void> {
    await this.api.setStarterKit({ id: 'devia-method', introSeen: true, ...(enabled !== null && { enabled }) });
    this.view.set(null);
  }

  more(): void {
    this.details.emit();
    void this.answer(null);
  }
}
