import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { describe, expect, it, vi } from 'vitest';

import type { DetectedAgentView } from '../../../../../../types/devia';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import type { LocalServerDraft } from '../settings-agent-local-model/settings-agent-local-model.component';
import { SettingsExecutionSectionComponent } from './settings-execution-section.component';

const agent = (id: string, models: string[] = []): DetectedAgentView => ({
  id, name: id, bin: id, streamFormat: 'plain', models: models.map((m) => ({ id: m, label: m })), available: true,
  providerType: 'cli', applicability: 'direct', selectable: true,
}) as DetectedAgentView;
const draft: LocalServerDraft = { baseUrl: 'http://h:1', token: '', contextWindow: 8000, models: ['qwen'] };

function mount(selected: string, localDrafts: Record<string, LocalServerDraft | null>, model = 'default') {
  TestBed.configureTestingModule({
    imports: [SettingsExecutionSectionComponent, TranslateModule.forRoot()],
    providers: [{ provide: ElectronApiService, useValue: { testAgent: vi.fn(), testLocalModels: vi.fn() } }],
  });
  const fixture = TestBed.createComponent(SettingsExecutionSectionComponent);
  fixture.componentRef.setInput('agents', [agent('pi', ['default', 'local/old']), agent('claude'), agent('gemini')]);
  fixture.componentRef.setInput('loadingAgents', false);
  fixture.componentRef.setInput('selectedAgentId', selected);
  fixture.componentRef.setInput('agentForm', { model, reasoning: 'default', env: {} });
  fixture.componentRef.setInput('localDrafts', localDrafts);
  fixture.detectChanges();
  return { fixture, comp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}

describe('SettingsExecutionSectionComponent — local model (S-118)', () => {
  it('lists the draft\'s models before saving, in place of the stored ones', () => {
    const { comp } = mount('pi', { pi: draft });
    expect(comp.modelOptions(comp.agents()[0]!).map((o) => o.value)).toEqual(['default', 'local/qwen']);
  });

  it('shows the section only for agents that support local models', () => {
    expect(mount('pi', { pi: null }).el.querySelector('ds-settings-agent-local-model')).not.toBeNull();
    TestBed.resetTestingModule();
    expect(mount('gemini', {}).el.querySelector('ds-settings-agent-local-model')).toBeNull();
  });

  it('removing the server puts a local model back to default', () => {
    const { comp } = mount('pi', { pi: draft }, 'local/qwen');
    comp.setLocalDraft('pi', null);
    expect(comp.agentForm().model).toBe('default');
    expect(comp.localDrafts()['pi']).toBeNull();
  });

  it('removing the server leaves a cloud model alone', () => {
    const { comp } = mount('pi', { pi: draft }, 'opus');
    comp.setLocalDraft('pi', null);
    expect(comp.agentForm().model).toBe('opus');
  });

  it('offers the other agents\' servers to copy, not its own nor the empty ones', () => {
    const { comp } = mount('claude', { pi: draft, claude: draft, codex: null, opencode: { ...draft, models: [] } });
    expect(comp.copySources('claude')).toEqual([{ id: 'pi', name: 'pi', server: draft }]);
  });
});
