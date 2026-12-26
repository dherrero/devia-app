/**
 * S-50: the "Instaladas" tab lets the user move a server between direct and code
 * mode. The tab only reports the choice; the modal calls the API.
 */
import { describe, it, expect, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';

import { McpInstalledTabComponent } from './mcp-installed-tab.component';
import { ElectronApiService } from '../../../../core/services/electron-api.service';
import type { McpServerView } from '../../../../../types/devia';

function view(over: Partial<McpServerView> = {}): McpServerView {
  return {
    id: 'tiendas', name: 'Tiendas', command: 'npx', args: ['-y', 'x'], enabled: true,
    agents: ['claude'], scope: 'global', source: 'npm', pinned: false, ...over,
  };
}

function setup(servers: McpServerView[]) {
  TestBed.configureTestingModule({
    imports: [McpInstalledTabComponent, TranslateModule.forRoot()],
    providers: [{ provide: ElectronApiService, useValue: { mcpProbe: vi.fn() } }],
  });
  const fixture = TestBed.createComponent(McpInstalledTabComponent);
  fixture.componentRef.setInput('servers', servers);
  fixture.componentRef.setInput('loading', false);
  fixture.detectChanges();
  const emitted: Array<{ server: McpServerView; exposure: string }> = [];
  fixture.componentInstance.exposureChanged.subscribe((e) => emitted.push(e));
  return { fixture, component: fixture.componentInstance, emitted };
}

describe('McpInstalledTabComponent — exposure (S-50)', () => {
  it('shows a server without exposure as direct and a codemode one as code mode', () => {
    const { component } = setup([view(), view({ id: 'b', exposure: 'codemode' })]);
    expect(component.exposureOf(view())).toBe('direct');
    expect(component.exposureOf(view({ exposure: 'codemode' }))).toBe('codemode');
  });

  it('reports a switch to code mode with the server it applies to', () => {
    const server = view();
    const { component, emitted } = setup([server]);
    component.setExposure(server, 'codemode');
    expect(emitted).toEqual([{ server, exposure: 'codemode' }]);
  });

  it('reports a switch back to direct', () => {
    const server = view({ exposure: 'codemode' });
    const { component, emitted } = setup([server]);
    component.setExposure(server, 'direct');
    expect(emitted).toEqual([{ server, exposure: 'direct' }]);
  });

  it('says nothing when the choice is the one the server already has', () => {
    const { component, emitted } = setup([view({ exposure: 'codemode' })]);
    component.setExposure(view({ exposure: 'codemode' }), 'codemode');
    component.setExposure(view(), 'direct');
    expect(emitted).toEqual([]);
  });

  it('ignores a value that is not one of the two choices', () => {
    const { component, emitted } = setup([view()]);
    component.setExposure(view(), 'hidden');
    expect(emitted).toEqual([]);
  });

  it('renders the selector for the selected server', () => {
    const { fixture } = setup([view()]);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('dv-button-toggle-group.exposure-toggle')).not.toBeNull();
    expect(el.querySelectorAll('.dvtg-item')).toHaveLength(2);
  });
});

describe('McpInstalledTabComponent — edit (T-562)', () => {
  function mount(servers: McpServerView[]) {
    TestBed.configureTestingModule({
      imports: [McpInstalledTabComponent, TranslateModule.forRoot()],
      providers: [{ provide: ElectronApiService, useValue: { mcpProbe: vi.fn() } }],
    });
    const fixture = TestBed.createComponent(McpInstalledTabComponent);
    fixture.componentRef.setInput('servers', servers);
    fixture.componentRef.setInput('loading', false);
    fixture.detectChanges();
    const asked: McpServerView[] = [];
    fixture.componentInstance.editRequested.subscribe((s) => asked.push(s));
    return { fixture, asked };
  }

  it('has an Edit button on the selected server, next to Remove', () => {
    const { fixture } = mount([view()]);
    const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.detail-actions dv-button'));
    expect(buttons).toHaveLength(2);
  });

  it('asks to edit the server that is selected, not the first one', () => {
    const second = view({ id: 'b', name: 'B' });
    const { fixture, asked } = mount([view(), second]);
    fixture.componentInstance.selectedKey.set('global:b');
    fixture.detectChanges();
    const edit = (fixture.nativeElement as HTMLElement).querySelector('.detail-actions dv-button') as HTMLElement;
    edit.querySelector('button')?.click();
    expect(asked).toEqual([second]);
  });
});

describe('McpInstalledTabComponent — connection status (T-691)', () => {
  const badge = (fixture: { nativeElement: unknown }): HTMLElement =>
    (fixture.nativeElement as HTMLElement).querySelector('[data-testid="mcp-status-badge"]') as HTMLElement;

  it('does not claim "connected" for a server nobody has probed', () => {
    const { fixture, component } = setup([view({ command: '/no/existe' })]);
    expect(component.statusOf(view())).toBe('unchecked');
    expect(badge(fixture).classList.contains('s-connected')).toBe(false);
    expect(badge(fixture).classList.contains('s-unchecked')).toBe(true);
  });

  it('shows connected only after a successful probe and error after a failed one', () => {
    const { fixture, component } = setup([view()]);
    component.probeResults.set({ 'global:tiendas': { ok: true } });
    fixture.detectChanges();
    expect(component.statusOf(view())).toBe('connected');
    expect(badge(fixture).classList.contains('s-connected')).toBe(true);

    component.probeResults.set({ 'global:tiendas': { ok: false, error: 'spawn /no/existe ENOENT' } });
    fixture.detectChanges();
    expect(component.statusOf(view())).toBe('error');
    expect(badge(fixture).classList.contains('s-error')).toBe(true);
  });
});


describe('McpInstalledTabComponent — same id in the project and globally', () => {
  it('acts on the one that was clicked', () => {
    const project = view({ scope: 'project', name: 'Project one' });
    const global = view({ scope: 'global', name: 'Global one' });
    const { fixture, component } = setup([global, project]);
    const removed: McpServerView[] = [];
    component.removeRequested.subscribe((s) => removed.push(s));
    const el = fixture.nativeElement as HTMLElement;

    (el.querySelector('.server-item') as HTMLElement).click(); // the project section comes first
    fixture.detectChanges();
    (el.querySelectorAll('.detail-actions dv-button button')[1] as HTMLElement).click();

    expect(removed).toEqual([project]);
    expect(el.querySelectorAll('.server-item.active')).toHaveLength(1);
  });
});
