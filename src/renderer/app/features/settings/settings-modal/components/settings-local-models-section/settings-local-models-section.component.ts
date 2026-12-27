import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonComponent } from '@devia/ui';
import { TranslateModule } from '@ngx-translate/core';

import {
  DEFAULT_LOCAL_CONTEXT,
  MAX_LOCAL_CONTEXT,
  MIN_LOCAL_CONTEXT,
  type ProbeFailure,
} from '../../../../../../../shared/domain/local-model';
import { AppStateService } from '../../../../../core/services/app-state.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';

/**
 * Settings › Execution › Local model server (S-117). Applied by its own button:
 * the agents' model lists depend on what the server reports.
 */
@Component({
  selector: 'ds-settings-local-models-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, FormsModule, TranslateModule],
  templateUrl: './settings-local-models-section.component.html',
  styleUrl: './settings-local-models-section.component.scss',
})
export class SettingsLocalModelsSectionComponent {
  private readonly api = inject(ElectronApiService);
  private readonly state = inject(AppStateService);

  /** The stored server changed: the model lists are stale. */
  readonly changed = output<void>();

  readonly exampleUrl = 'http://localhost:1234';
  readonly minContext = MIN_LOCAL_CONTEXT;
  readonly maxContext = MAX_LOCAL_CONTEXT;

  readonly url = signal('');
  readonly token = signal('');
  readonly context = signal(DEFAULT_LOCAL_CONTEXT);
  readonly models = signal<string[]>([]);
  readonly failure = signal<ProbeFailure | null>(null);
  readonly testing = signal(false);
  readonly saved = signal(false);
  readonly canSave = computed(
    () =>
      this.models().length > 0 &&
      Number.isInteger(this.context()) &&
      this.context() >= MIN_LOCAL_CONTEXT &&
      this.context() <= MAX_LOCAL_CONTEXT,
  );

  constructor() {
    const server = this.state.config()?.localModelServer;
    if (!server) return;
    this.url.set(server.baseUrl);
    this.token.set(server.token ?? '');
    this.context.set(server.contextWindow);
    this.models.set(server.models);
    this.saved.set(true);
  }

  setUrl(value: string): void {
    this.url.set(value);
    this.discardResult();
  }

  setToken(value: string): void {
    this.token.set(value);
    this.discardResult();
  }

  private discardResult(): void {
    this.models.set([]);
    this.failure.set(null);
  }

  async test(): Promise<void> {
    const baseUrl = this.url().trim();
    const token = this.token().trim();
    this.testing.set(true);
    this.discardResult();
    try {
      const result = await this.api.testLocalModels({ baseUrl, ...(token && { token }) });
      // The fields moved on while waiting: this answer is about other ones.
      if (baseUrl !== this.url().trim() || token !== this.token().trim()) return;
      if (result.ok) this.models.set(result.models);
      else this.failure.set(result.reason);
    } finally {
      this.testing.set(false);
    }
  }

  async save(): Promise<void> {
    if (!this.canSave()) return;
    const token = this.token().trim();
    await this.state.saveConfig({
      localModelServer: {
        baseUrl: this.url().trim(),
        ...(token && { token }),
        contextWindow: this.context(),
        models: this.models(),
      },
    });
    this.saved.set(true);
    this.changed.emit();
  }

  async remove(): Promise<void> {
    // `null` is how the config repository is told to drop the block.
    await this.state.saveConfig({ localModelServer: null as never });
    this.url.set('');
    this.token.set('');
    this.context.set(DEFAULT_LOCAL_CONTEXT);
    this.discardResult();
    this.saved.set(false);
    this.changed.emit();
  }
}
