/**
 * S-71 — a guard event becomes one system message in the thread of the run it
 * belongs to, and never in another project's. The event carries no command or path.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppStateService } from './app-state.service';
import { ElectronApiService } from './electron-api.service';
import { ToastService } from './toast.service';
import type { GuardTriggeredEvent } from '../../../../shared/domain/guards';

const noop = (): void => undefined;
let guardCb: ((e: GuardTriggeredEvent) => void) | null = null;

const mockApi = new Proxy({} as Record<string, unknown>, {
  get: (target, prop: string) => {
    if (prop === 'platform') return 'linux';
    if (prop === 'isWSL') return false;
    if (prop === 'onGuardTriggered') return (cb: (e: GuardTriggeredEvent) => void) => { guardCb = cb; };
    if (prop === 'getRunModes') return () => Promise.resolve([]);
    if (prop in target) return target[prop];
    return noop;
  },
}) as unknown as ElectronApiService;

const event = (over: Partial<GuardTriggeredEvent> = {}): GuardTriggeredEvent => ({
  project: '/ws/proj-a', runId: 'run-1', agentId: 'claude', ruleId: 'force-push', action: 'warn',
  tool: 'Bash', kind: 'shell', description: 'A git push with --force', ...over,
});

describe('AppStateService — guard:triggered → thread message (S-71)', () => {
  let service: AppStateService;

  beforeEach(async () => {
    guardCb = null;
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [AppStateService, { provide: ElectronApiService, useValue: mockApi }, { provide: ToastService, useValue: { show: vi.fn() } }],
    }).compileComponents();
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {
      app_state: {
        guard_warn: 'WARN {{rule}}: {{description}}',
        guard_stop: 'STOP {{rule}}: {{description}} already emitted',
        guard_repeat: 'REPEAT {{rule}}',
      },
    });
    translate.use('en');
    service = TestBed.inject(AppStateService);
    (service as unknown as { wireBridgeEvents(): void })['wireBridgeEvents']();
  });

  const fire = (e: GuardTriggeredEvent): void => {
    expect(guardCb).not.toBeNull();
    guardCb!(e);
  };
  const thread = (project: string) => service.chats().get(project) ?? [];

  it('a warning appends ONE system message to the right session, naming the rule', () => {
    fire(event());
    expect(thread('/ws/proj-a')).toHaveLength(1);
    expect(thread('/ws/proj-a')[0]).toMatchObject({ role: 'system' });
    expect(thread('/ws/proj-a')[0]?.text).toContain('force-push');
    expect(thread('/ws/proj-b')).toHaveLength(0);
  });

  it('a stop says the call had already been emitted', () => {
    fire(event({ action: 'stop' }));
    expect(thread('/ws/proj-a')[0]?.text).toContain('STOP');
    expect(thread('/ws/proj-a')[0]?.text).toContain('force-push');
  });

  it('announces a repeating rule three times and then once as repeated', () => {
    for (let i = 0; i < 7; i += 1) fire(event());
    expect(thread('/ws/proj-a')).toHaveLength(4);
    expect(thread('/ws/proj-a')[3]?.text).toContain('REPEAT');
  });

  it('counts per run and rule', () => {
    for (let i = 0; i < 4; i += 1) fire(event());
    fire(event({ runId: 'run-2' }));
    fire(event({ ruleId: 'hard-reset' }));
    expect(thread('/ws/proj-a')).toHaveLength(4 + 2);
  });
});
