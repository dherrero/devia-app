import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProbeResult } from '../../../../../../../shared/domain/local-model';
import { ElectronApiService } from '../../../../../core/services/electron-api.service';
import { SettingsAgentLocalModelComponent, type LocalServerDraft } from './settings-agent-local-model.component';

const testLocalModels = vi.fn<(i: { baseUrl: string; token?: string }) => Promise<ProbeResult>>();
const saved: LocalServerDraft = { baseUrl: 'http://h:1', token: 'tok', contextWindow: 8000, models: ['m'] };

/** Mounts the section and plays the parent: every emitted draft goes back in. */
function mount(draft: LocalServerDraft | null = null) {
  const fixture = TestBed.createComponent(SettingsAgentLocalModelComponent);
  const emitted: (LocalServerDraft | null)[] = [];
  fixture.componentRef.setInput('draft', draft);
  fixture.componentInstance.draftChange.subscribe((d) => {
    emitted.push(d);
    fixture.componentRef.setInput('draft', d);
  });
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, comp: fixture.componentInstance, emitted, el, last: () => emitted.at(-1) };
}

describe('SettingsAgentLocalModelComponent (S-118)', () => {
  beforeEach(() => {
    testLocalModels.mockReset().mockResolvedValue({ ok: true, models: ['qwen'] });
    TestBed.configureTestingModule({
      imports: [SettingsAgentLocalModelComponent, TranslateModule.forRoot()],
      providers: [{ provide: ElectronApiService, useValue: { testLocalModels } }],
    });
  });

  it('is collapsed without a server and open with one', () => {
    expect(mount().el.querySelector('input')).toBeNull();
    expect(mount(saved).el.querySelector('input')).not.toBeNull();
  });

  it('a new address drops the token and the models of the former server', () => {
    const { comp, last } = mount(saved);
    comp.setUrl('http://other');
    expect(last()).toEqual({ baseUrl: 'http://other', token: '', contextWindow: 8000, models: [] });
  });

  it.each([
    ['a failed test', async (comp: SettingsAgentLocalModelComponent) => {
      testLocalModels.mockResolvedValue({ ok: false, reason: 'unreachable' });
      await comp.test();
    }],
    ['editing the saved token', async (comp: SettingsAgentLocalModelComponent) => { comp.setToken('tok2'); }],
  ])('never takes a token to a new address after %s', async (_name, before) => {
    const { comp, last } = mount(saved);
    await before(comp);
    comp.setUrl('http://other');
    expect(last()?.token).toBe('');
  });

  it('drops a typed token once it has been sent to an address', async () => {
    const { comp, last } = mount();
    comp.setToken('tok');
    comp.setUrl('http://a');
    testLocalModels.mockResolvedValue({ ok: false, reason: 'unauthorized' });
    await comp.test();
    comp.setUrl('http://b');
    expect(last()?.token).toBe('');
  });

  it('keeps the models of a saved server that is down for a moment', async () => {
    testLocalModels.mockResolvedValue({ ok: false, reason: 'unreachable' });
    const { comp, emitted } = mount(saved);
    await comp.test();
    expect(comp.server().models).toEqual(['m']);
    expect(emitted).toEqual([]);
    expect(comp.problem()).toBe('unreachable');
  });

  it('keeps a token typed before the address', () => {
    const { comp, last } = mount();
    comp.setToken('tok');
    comp.setUrl('h');
    comp.setUrl('ht');
    expect(last()?.token).toBe('tok');
    expect(last()?.contextWindow).toBe(32768);
  });

  it('a new token drops the models', () => {
    const { comp, last } = mount(saved);
    comp.setToken('other');
    expect(last()?.models).toEqual([]);
  });

  it('a successful test hands the models to the parent', async () => {
    const { comp, last } = mount({ ...saved, token: ' tok ', models: [] });
    await comp.test();
    expect(testLocalModels).toHaveBeenCalledWith({ baseUrl: 'http://h:1', token: 'tok' });
    expect(last()?.models).toEqual(['qwen']);
  });

  it('ignores an answer about an address that has changed meanwhile', async () => {
    let answer!: (r: ProbeResult) => void;
    testLocalModels.mockReturnValue(new Promise((r) => { answer = r; }));
    const { comp, last } = mount({ ...saved, models: [] });
    const pending = comp.test();
    comp.setUrl('http://other');
    answer({ ok: true, models: ['qwen'] });
    await pending;
    expect(last()?.models).toEqual([]);
  });

  it.each([
    ['a failed test', () => testLocalModels.mockResolvedValue({ ok: false, reason: 'unauthorized' }), 'unauthorized'],
    ['a server with no models', () => testLocalModels.mockResolvedValue({ ok: true, models: [] }), 'noModels'],
    ['a rejected call', () => testLocalModels.mockRejectedValue(new Error('boom')), 'unreachable'],
  ])('says why after %s', async (_name, arrange, problem) => {
    arrange();
    const { comp, fixture, el } = mount({ ...saved, models: [] });
    await comp.test();
    fixture.detectChanges();
    expect(comp.problem()).toBe(problem);
    expect(el.querySelector('[role="alert"]')).not.toBeNull();
    expect(comp.testing()).toBe(false);
  });

  it('copies another agent\'s server as an independent copy', () => {
    const source = { ...saved, models: ['m'] };
    const { comp, fixture, last } = mount();
    fixture.componentRef.setInput('others', [{ id: 'pi', name: 'Pi', server: source }]);
    comp.copyFrom('pi');
    expect(last()).toEqual(source);
    last()?.models.push('x');
    expect(source.models).toEqual(['m']);
  });

  it('offers no copy when no other agent has a server', () => {
    const { el } = mount(saved);
    expect(el.querySelector('.copy-from')).toBeNull();
  });

  it.each([
    ['below the configured context', 4096, true],
    ['equal to it', 8000, false],
    ['above it', 16000, false],
  ])('warns only when a loaded model is %s', async (_name, loaded, warns) => {
    testLocalModels.mockResolvedValue({ ok: true, models: ['qwen'], loadedContext: { qwen: loaded } });
    const { comp, fixture, el } = mount({ ...saved, models: [] });
    await comp.test();
    fixture.detectChanges();
    expect(el.querySelector('.context-warning') !== null).toBe(warns);
  });

  it('follows the configured context and forgets the warning on a new address', async () => {
    testLocalModels.mockResolvedValue({ ok: true, models: ['qwen'], loadedContext: { qwen: 4096 } });
    const { comp, fixture, el } = mount({ ...saved, models: [] });
    const warning = () => {
      fixture.detectChanges();
      return el.querySelector('.context-warning');
    };
    await comp.test();
    comp.setContext(4096);
    expect(warning()).toBeNull();
    comp.setContext(8000);
    expect(warning()).not.toBeNull();
    comp.setUrl('http://other');
    expect(warning()).toBeNull();
  });

  it('removes the server', () => {
    const { comp, last } = mount(saved);
    comp.remove();
    expect(last()).toBeNull();
  });
});
