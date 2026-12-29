import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AlertComponent, ButtonComponent, IconComponent, SelectComponent } from '@devia/ui';
import { LucideChevronRight } from '@lucide/angular';
import { TranslateModule } from '@ngx-translate/core';

import {
  DEFAULT_LOCAL_CONTEXT,
  MAX_LOCAL_CONTEXT,
  MIN_LOCAL_CONTEXT,
  type ProbeFailure,
} from '../../../../../../../shared/domain/local-model';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';

/** An agent's local server as edited in Settings; `models` is empty until a test succeeds. */
export interface LocalServerDraft {
  baseUrl: string;
  token: string;
  contextWindow: number;
  models: string[];
  /** Typed and not yet sent anywhere. Absent: the token belongs to the current address. */
  tokenTyped?: boolean;
}

export interface LocalServerSource {
  id: string;
  name: string;
  server: LocalServerDraft;
}

const EMPTY: LocalServerDraft = { baseUrl: '', token: '', contextWindow: DEFAULT_LOCAL_CONTEXT, models: [] };

/**
 * Settings › Execution › an agent's panel › Local model (S-118). Presentational:
 * the dialog owns the draft and saves it with everything else.
 */
@Component({
  selector: 'ds-settings-agent-local-model',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AlertComponent, ButtonComponent, FormsModule, IconComponent, SelectComponent, TranslateModule],
  templateUrl: './settings-agent-local-model.component.html',
  styleUrl: './settings-agent-local-model.component.scss',
})
export class SettingsAgentLocalModelComponent implements OnInit {
  private readonly api = inject(ElectronApiService);
  private destroyed = false;

  readonly LucideChevronRight = LucideChevronRight;
  readonly draft = input<LocalServerDraft | null>(null);
  /** Other agents with a server, to copy from. */
  readonly others = input<LocalServerSource[]>([]);
  readonly draftChange = output<LocalServerDraft | null>();

  readonly exampleUrl = 'http://localhost:1234';
  readonly minContext = MIN_LOCAL_CONTEXT;
  readonly maxContext = MAX_LOCAL_CONTEXT;

  readonly open = signal(false);
  readonly testing = signal(false);
  readonly problem = signal<ProbeFailure | 'noModels' | null>(null);
  readonly server = computed(() => this.draft() ?? EMPTY);
  /** What the last test reported, with the address and token it was about. */
  private readonly loaded = signal<{ baseUrl: string; token: string; context: Record<string, number> } | null>(null);
  readonly smallContexts = computed(() => {
    const last = this.loaded();
    const { baseUrl, token, contextWindow } = this.server();
    if (!last || last.baseUrl !== baseUrl.trim() || last.token !== token.trim()) return [];
    return Object.entries(last.context)
      .filter(([, loaded]) => loaded < contextWindow)
      .map(([model, loaded]) => ({ model, loaded }));
  });
  readonly copyOptions = computed(() => [{ value: '', label: '—' }, ...this.others().map((o) => ({ value: o.id, label: o.name }))]);

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.destroyed = true; });
  }

  ngOnInit(): void {
    this.open.set(this.draft() !== null);
  }

  /** A new address is another machine: the token and the models of the former one do not follow. */
  setUrl(baseUrl: string): void {
    const current = this.server();
    this.change({ ...current, baseUrl, token: current.tokenTyped ? current.token : '', models: [] });
  }

  setToken(token: string): void {
    const current = this.server();
    // Only a token started from an empty field is free to follow an address change.
    this.change({ ...current, token, models: [], ...(current.token === '' && { tokenTyped: true }) });
  }

  setContext(contextWindow: number | null): void {
    this.draftChange.emit({ ...this.server(), contextWindow: contextWindow ?? 0 });
  }

  copyFrom(agentId: string): void {
    const source = this.others().find((o) => o.id === agentId);
    if (!source) return;
    const { baseUrl, token, contextWindow, models } = source.server;
    this.change({ baseUrl, token, contextWindow, models: [...models] });
  }

  remove(): void {
    this.change(null);
  }

  async test(): Promise<void> {
    const asked = this.server();
    const baseUrl = asked.baseUrl.trim();
    const token = asked.token.trim();
    this.testing.set(true);
    this.problem.set(null);
    this.loaded.set(null);
    // From here on the token has been sent to this address.
    if (asked.tokenTyped) this.draftChange.emit({ ...asked, tokenTyped: false });
    try {
      const result = await this.api.testLocalModels({ baseUrl, ...(token && { token }) });
      const now = this.server();
      // Closed, or the fields moved on while waiting: this answer is about something else.
      if (this.destroyed || baseUrl !== now.baseUrl.trim() || token !== now.token.trim()) return;
      if (!result.ok) {
        // Models still there mean this very address and token worked before: an outage keeps them.
        this.problem.set(result.reason);
        return;
      }
      this.draftChange.emit({ ...now, models: result.models });
      this.loaded.set({ baseUrl, token, context: result.loadedContext ?? {} });
      this.problem.set(result.models.length ? null : 'noModels');
    } catch (err) {
      console.warn('[settings] local model test failed:', err);
      this.problem.set('unreachable');
    } finally {
      this.testing.set(false);
    }
  }

  private change(draft: LocalServerDraft | null): void {
    this.problem.set(null);
    this.draftChange.emit(draft);
  }
}
