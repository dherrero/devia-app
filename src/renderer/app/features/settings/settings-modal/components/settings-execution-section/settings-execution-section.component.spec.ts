/**
 * T-678 — clicking an agent row only SHOWS its configuration; the radio is the only control that
 * makes it the default. Before, a click to look at Pi flipped the default and left "unsaved changes".
 */
import { describe, it, expect, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsExecutionSectionComponent } from './settings-execution-section.component';
import { ProjectDrafts } from '../../project-drafts.service';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import type { DetectedAgentView } from '../../../../../../types/devia';

const agent = (id: string, name: string, selectable = true): DetectedAgentView => ({
  id, name, bin: id, streamFormat: 'plain', models: [], available: true, providerType: 'cli',
  applicability: 'direct', selectable,
}) as DetectedAgentView;

function mount(over: { selected?: string; def?: string } = {}) {
  TestBed.configureTestingModule({
    imports: [SettingsExecutionSectionComponent, TranslateModule.forRoot()],
    providers: [ProjectDrafts, { provide: ElectronApiService, useValue: { testAgent: vi.fn() } }],
  });
  const fixture = TestBed.createComponent(SettingsExecutionSectionComponent);
  fixture.componentRef.setInput('agents', [agent('claude', 'Claude Code'), agent('pi', 'Pi'), agent('hermes', 'Hermes', false)]);
  fixture.componentRef.setInput('loadingAgents', false);
  fixture.componentRef.setInput('selectedAgentId', over.selected ?? 'claude');
  fixture.componentRef.setInput('defaultAgentId', over.def ?? 'claude');
  fixture.componentRef.setInput('agentForm', { model: 'default', reasoning: 'default', env: {} });
  fixture.detectChanges();
  const viewed: string[] = [];
  const defaults: string[] = [];
  fixture.componentInstance.agentSelected.subscribe((id) => viewed.push(id));
  fixture.componentInstance.agentDefaultSelected.subscribe((id) => defaults.push(id));
  const el = fixture.nativeElement as HTMLElement;
  const row = (name: string): HTMLElement =>
    Array.from(el.querySelectorAll<HTMLElement>('.agent-row')).find((r) => r.textContent?.includes(name))!;
  return { fixture, el, row, viewed, defaults };
}

describe('SettingsExecutionSectionComponent — view vs default (T-678)', () => {
  it('a row click shows that agent and does NOT make it the default', () => {
    const { row, viewed, defaults } = mount();
    row('Pi').click();
    expect(viewed).toEqual(['pi']);
    expect(defaults).toEqual([]);
  });

  it('the radio makes the agent the default and does not also fire the row view', () => {
    const { row, viewed, defaults } = mount();
    (row('Pi').querySelector('.agent-radio') as HTMLElement).click();
    expect(defaults).toEqual(['pi']);
    expect(viewed).toEqual([]);
  });

  it('the checked radio follows the DEFAULT, not the agent on screen', () => {
    const { fixture, row } = mount({ selected: 'pi', def: 'claude' });
    expect(row('Claude Code').classList.contains('active')).toBe(true);
    expect(row('Pi').classList.contains('active')).toBe(false);
    expect(row('Pi').querySelector('.agent-radio')?.getAttribute('aria-checked')).toBe('false');
    expect(row('Claude Code').querySelector('.agent-radio')?.getAttribute('aria-checked')).toBe('true');
    expect(fixture.componentInstance.expandedAgentId()).toBe('pi'); // its panel is the open one
  });

  it('an unavailable agent can be neither viewed nor made default', () => {
    const { row, viewed, defaults } = mount();
    row('Hermes').click();
    (row('Hermes').querySelector('.agent-radio') as HTMLElement).click();
    expect(viewed).toEqual([]);
    expect(defaults).toEqual([]);
  });
});

describe('SettingsExecutionSectionComponent — secrets (UC-FIX-017)', () => {
  it('shows a stored secret masked until the user chooses to replace it', () => {
    TestBed.resetTestingModule();
    const { fixture, el } = mount();
    fixture.componentRef.setInput('agents', [{ ...agent('claude', 'Claude Code'), envOverrideKeys: ['ANTHROPIC_API_KEY'] }]);
    fixture.componentRef.setInput('agentForm', { model: 'default', reasoning: 'default', env: { ANTHROPIC_API_KEY: 'sk-secret' } });
    fixture.componentInstance.toggleEnv();
    fixture.detectChanges();

    expect(el.querySelector('.secret-mask')).not.toBeNull();
    expect(el.innerHTML).not.toContain('sk-secret');

    fixture.componentInstance.startEditSecret('ANTHROPIC_API_KEY');
    fixture.detectChanges();

    expect(el.querySelector('.secret-mask')).toBeNull();
    expect(fixture.componentInstance.agentForm().env['ANTHROPIC_API_KEY']).toBe('');
  });
});

describe('SettingsExecutionSectionComponent — worker roles', () => {
  it('mounts them with the dual review, only when cross-agent is on', () => {
    TestBed.resetTestingModule();
    const { fixture, el } = mount();
    expect(el.querySelector('ds-settings-worker-roles-section')).toBeNull();
    fixture.componentRef.setInput('crossAgent', { ...fixture.componentInstance.crossAgent(), enabled: true });
    fixture.detectChanges();
    expect(el.querySelector('ds-settings-worker-roles-section')).not.toBeNull();
  });
});
