import { describe, it, expect, vi } from 'vitest';
import {
  createCommandRouter,
  ConfigActiveProjectStore,
  type ActiveProjectStore,
  type RemoteCommandPorts,
  type RemoteProjectInfo,
  RunForwarder,
  planFileBatches,
} from './command-router';
import { PartialUploadError, TelegramController, type OutboundFile } from './telegram-controller';
import { TelegramApiError } from '../infrastructure/telegram-client';
import { RunGateway, type RunEndEvent } from '../../../shared/run-gateway';
import type { IncomingMessage } from './telegram-controller';
import type { ConfigRepository } from '../../../shared/ports';
import { RunModeStore } from '../../../shared/run-mode-store';
import { DEFAULT_CONFIG, type DeviaConfig } from '../../../../shared/domain/config';
import { buildAssignQuestion, type WorkerRun } from '../../../../shared/domain/cross-agent';
import { REMOTE_COMMANDS } from './commands';
import { buildAskUserCard, buildAssignCard } from '../../../../shared/domain/remote-card';
import { testTranslator } from '../../../shared/i18n/testing';

const translator = testTranslator();

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function makeMsg(text: string, replies: string[]): IncomingMessage {
  return {
    chatId: 1,
    text,
    messageId: 1,
    date: 1,
    reply: async (t: string) => { replies.push(t); },
  };
}

function mutableProject(initial: string | null): ActiveProjectStore {
  let value = initial;
  return { get: () => value, set: (p) => { value = p; } };
}

// Fake workspace tree: keyed by subpath ('' = root). Mirrors the real
// scanner — top-level entries are containers, projects live nested.
const TREE: Record<string, RemoteProjectInfo[]> = {
  '': [
    { path: 'Eviatech', name: 'Eviatech', runnable: false },
    { path: 'standalone', name: 'standalone', runnable: true },
  ],
  Eviatech: [
    { path: 'Eviatech/devia', name: 'devia', runnable: true },
    { path: 'Eviatech/sub', name: 'sub', runnable: false },
  ],
};

function fakePorts(over: Partial<RemoteCommandPorts> = {}): RemoteCommandPorts {
  const runnable = (p: string): boolean => {
    for (const entries of Object.values(TREE)) {
      const hit = entries.find((e) => e.path === p);
      if (hit) return hit.runnable;
    }
    return true;
  };
  return {
    listProjects: (subpath = '') => TREE[subpath] ?? [],
    isRunnable: runnable,
    isRunning: () => false,
    agentLabel: () => 'claude',
    allowShell: () => false,
    ...over,
  };
}

const assistantLine = (text: string): string =>
  JSON.stringify({ type: 'text_delta', delta: text });

describe('createCommandRouter — instructions', () => {
  it('replies with help for /help', async () => {
    const router = createCommandRouter({ translator, gateway: new RunGateway(), activeProject: mutableProject('p'), ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('/help', replies));
    expect(replies[0]).toContain('control remoto');
  });

  it('warns when no project is active', async () => {
    const router = createCommandRouter({ translator, gateway: new RunGateway(), activeProject: mutableProject(null), ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('haz algo', replies));
    expect(replies[0]).toContain('No hay proyecto activo');
  });

  it('submits free text and streams the agent reply back on completion', async () => {
    const gateway = new RunGateway();
    const submitted: Array<{ project: string; text: string }> = [];
    gateway.bindSubmit((project, text) => { submitted.push({ project, text }); return { queued: false }; });

    const router = createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject('devia/app'),
      ports: fakePorts(),
      now: () => 0,
      heartbeatMs: 10_000_000,
    });
    const replies: string[] = [];
    await router(makeMsg('arregla el bug', replies));

    expect(submitted).toEqual([{ project: 'devia/app', text: 'arregla el bug' }]);
    expect(replies[0]).toBe('▶️ Ejecutando en *app*…');

    gateway.publish({ type: 'start', project: 'devia/app' });
    gateway.publish({ type: 'output', project: 'devia/app', line: assistantLine('Listo, bug arreglado') });
    gateway.publish({ type: 'end', project: 'devia/app', code: 0 });
    await flush();

    const final = replies.at(-1) ?? '';
    expect(final).toContain('Listo, bug arreglado');
    expect(final).toContain('Completado');
  });

  it('emits a "still working" heartbeat every 2 min while a run is in flight', async () => {
    vi.useFakeTimers();
    try {
      const gateway = new RunGateway();
      gateway.bindSubmit(() => ({ queued: false }));
      // No heartbeatMs override → exercises the real 2-minute default.
      const router = createCommandRouter({ translator,
        gateway,
        activeProject: mutableProject('Eviatech/devia'),
        ports: fakePorts(),
      });
      const replies: string[] = [];
      await router(makeMsg('tarea larga', replies));
      gateway.publish({ type: 'start', project: 'Eviatech/devia' });

      const beats = (): number => replies.filter((r) => r.includes('Sigo trabajando')).length;
      expect(beats()).toBe(0);

      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
      expect(beats()).toBe(1);

      await vi.advanceTimersByTimeAsync(2 * 60 * 1000);
      expect(beats()).toBe(2);

      // `end` stops the heartbeat — no further beats however long we wait.
      gateway.publish({ type: 'end', project: 'Eviatech/devia', code: 0 });
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      expect(beats()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a queued instruction', async () => {
    const gateway = new RunGateway();
    gateway.bindSubmit(() => ({ queued: true, position: 3 }));
    const router = createCommandRouter({ translator, gateway, activeProject: mutableProject('devia/app'), ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('otra cosa', replies));
    expect(replies[0]).toContain('Encolada (#3)');
  });

  it('surfaces an error footer when the run fails', async () => {
    const gateway = new RunGateway();
    gateway.bindSubmit(() => ({ queued: false }));
    const router = createCommandRouter({ translator, gateway, activeProject: mutableProject('p'), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9 });
    const replies: string[] = [];
    await router(makeMsg('algo', replies));
    gateway.publish({ type: 'end', project: 'p', code: 1, error: 'boom' });
    await flush();
    expect(replies.at(-1)).toContain('Error');
  });
});

describe('createCommandRouter — project commands', () => {
  it('/projects lists the root with copy-paste /use prefixes, icons and marks', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('standalone'),
      ports: fakePorts({ isRunning: (p) => p === 'standalone' }),
    });
    const replies: string[] = [];
    await router(makeMsg('/projects', replies));
    expect(replies[0]).toContain('`/use Eviatech`'); // copy-paste prefix
    expect(replies[0]).toContain('`/use standalone`');
    expect(replies[0]).toContain('📂'); // container icon (Eviatech)
    expect(replies[0]).toContain('📦'); // runnable icon (standalone)
    expect(replies[0]).toContain('➡️'); // active marker on standalone
    expect(replies[0]).toContain('🟢'); // running marker on standalone
  });

  it('/projects browses into the active container folder', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('Eviatech'),
      ports: fakePorts(),
    });
    const replies: string[] = [];
    await router(makeMsg('/projects', replies));
    expect(replies[0]).toContain('Contenido de');
    expect(replies[0]).toContain('`/use Eviatech/devia`'); // nested project
    expect(replies[0]).toContain('`/use Eviatech/sub`');
    expect(replies[0]).toContain('⬆️'); // go-up navigation line
  });

  it('/use resolves a nested path', async () => {
    const active = mutableProject(null);
    const router = createCommandRouter({ translator, gateway: new RunGateway(), activeProject: active, ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('/use Eviatech/devia', replies));
    expect(active.get()).toBe('Eviatech/devia');
    expect(replies[0]).toContain('Proyecto activo');
  });

  it('/use without an argument returns to the root, clearing the active project', async () => {
    const active = mutableProject('Eviatech/devia');
    const router = createCommandRouter({ translator, gateway: new RunGateway(), activeProject: active, ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('/use', replies));
    expect(active.get()).toBeNull();
    expect(replies[0]).toContain('raíz');
  });

  it('/use warns when the target is a container folder', async () => {
    const active = mutableProject(null);
    const router = createCommandRouter({ translator, gateway: new RunGateway(), activeProject: active, ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('/use Eviatech', replies));
    expect(active.get()).toBe('Eviatech');
    expect(replies[0]).toContain('carpeta');
    expect(replies[0]).toContain('/projects');
  });

  it('/use a runnable project notifies the desktop to switch', async () => {
    const switched: string[] = [];
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject(null),
      ports: fakePorts(),
      onActiveProjectChange: (p) => switched.push(p),
    });
    await router(makeMsg('/use Eviatech/devia', []));
    expect(switched).toEqual(['Eviatech/devia']);
  });

  it('/use a container folder does not switch the desktop', async () => {
    const switched: string[] = [];
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject(null),
      ports: fakePorts(),
      onActiveProjectChange: (p) => switched.push(p),
    });
    await router(makeMsg('/use Eviatech', []));
    expect(switched).toEqual([]);
  });

  it('/use rejects an unknown project', async () => {
    const router = createCommandRouter({ translator, gateway: new RunGateway(), activeProject: mutableProject(null), ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('/use nope', replies));
    expect(replies[0]).toContain('No encuentro');
  });

  it('/status reports project, running state and agent', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({ isRunning: () => true, agentLabel: () => 'claude (opus)' }),
    });
    const replies: string[] = [];
    await router(makeMsg('/status', replies));
    expect(replies[0]).toContain('app');
    expect(replies[0]).toContain('ejecutando');
    expect(replies[0]).toContain('claude (opus)');
  });

  it('/status includes the active project branch and dirty state', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'feat/x', dirty: true, defaultBranch: 'main', ahead: 0, behind: 0, changedCount: 2 }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/status', replies));
    expect(replies[0]).toContain('feat/x');
    expect(replies[0]).toContain('con cambios');
    expect(replies[0]).toContain('por defecto: main');
  });

  it('/status shows a clean branch without the default-branch note', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'main', dirty: false, defaultBranch: 'main', ahead: 0, behind: 0, changedCount: 0 }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/status', replies));
    expect(replies[0]).toContain('main');
    expect(replies[0]).toContain('limpia');
    expect(replies[0]).not.toContain('por defecto');
  });

  it('/status reports when the active project is not a git repo', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({ gitInfo: () => null }),
    });
    const replies: string[] = [];
    await router(makeMsg('/status', replies));
    expect(replies[0]).toContain('sin repositorio git');
  });

  it('/status shows context % and accumulated cost (S-7)', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        sessionStats: () => ({
          agentId: 'claude', model: 'claude-opus-4-8',
          contextWindow: 1_000_000, contextTokens: 250_000,
          costUsd: 0.7312, turnCount: 3, compactions: [], updatedAt: 1,
        }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/status', replies));
    expect(replies[0]).toContain('25%');
    expect(replies[0]).toContain('250.000 / 1.000.000 tokens');
    expect(replies[0]).toContain('$0.7312');
  });

  it('/status omits the context line but shows cost when no tokens were reported', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        sessionStats: () => ({
          agentId: 'gemini', costUsd: 0, turnCount: 1, compactions: [], updatedAt: 1,
        }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/status', replies));
    expect(replies[0]).not.toContain('Contexto:');
    expect(replies[0]).toContain('$0.0000');
  });

  it('/sync runs the syncer when on a non-default clean branch', async () => {
    const calls: string[] = [];
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'feat/x', dirty: false, defaultBranch: 'main', ahead: 0, behind: 0, changedCount: 0 }),
        syncGit: async (p) => { calls.push(p); return { ok: true, branch: 'main', message: 'Sincronizado con main.' }; },
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(calls).toEqual(['devia/app']);
    expect(replies.some((r) => r.includes('Sincronizando'))).toBe(true);
    expect(replies.at(-1)).toContain('Sincronizado con main');
  });

  it('/sync refuses when already on the default branch', async () => {
    const calls: string[] = [];
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'main', dirty: false, defaultBranch: 'main', ahead: 0, behind: 0, changedCount: 0 }),
        syncGit: async (p) => { calls.push(p); return { ok: true, message: 'sync' }; },
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(calls).toEqual([]);
    expect(replies[0]).toContain('Ya estás en');
  });

  it('/sync refuses when the working tree is dirty', async () => {
    const calls: string[] = [];
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'feat/x', dirty: true, defaultBranch: 'main', ahead: 0, behind: 0, changedCount: 2 }),
        syncGit: async (p) => { calls.push(p); return { ok: true, message: 'sync' }; },
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(calls).toEqual([]);
    expect(replies[0]).toContain('cambios sin confirmar');
  });

  it('/sync refuses when the project is not a git repo', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => null,
        syncGit: async () => ({ ok: true, message: 'sync' }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(replies[0]).toContain('no es un repositorio git');
  });

  it('/sync refuses when the default branch is unknown', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'feat/x', dirty: false, defaultBranch: null, ahead: 0, behind: 0, changedCount: 0 }),
        syncGit: async () => ({ ok: true, message: 'sync' }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(replies[0]).toContain('rama principal');
  });

  it('/sync warns when there is no active project', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject(null),
      ports: fakePorts({ syncGit: async () => ({ ok: true, message: 'sync' }) }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(replies[0]).toContain('Sin proyecto activo');
  });

  it('/sync surfaces the syncer error when it fails', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'feat/x', dirty: false, defaultBranch: 'main', ahead: 0, behind: 0, changedCount: 0 }),
        syncGit: async () => ({ ok: false, branch: 'main', message: 'fatal: refusing to merge unrelated histories' }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(replies.at(-1)).toContain('Sync falló');
    expect(replies.at(-1)).toContain('refusing to merge');
  });

  it('/sync reports unavailable when the port is not wired', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({
        gitInfo: () => ({ branch: 'feat/x', dirty: false, defaultBranch: 'main', ahead: 0, behind: 0, changedCount: 0 }),
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('/sync', replies));
    expect(replies[0]).toContain('no está disponible');
  });

  it('/stop cancels the active run', async () => {
    const gateway = new RunGateway();
    const stopped: string[] = [];
    gateway.bindStop((p) => { stopped.push(p); return true; });
    const router = createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({ isRunning: () => true }),
    });
    const replies: string[] = [];
    await router(makeMsg('/stop', replies));
    expect(stopped).toEqual(['devia/app']);
    expect(replies[0]).toContain('Detenido');
  });

  it('/clean resets the session', async () => {
    const gateway = new RunGateway();
    const reset: string[] = [];
    gateway.bindResetSession((p) => { reset.push(p); return true; });
    const router = createCommandRouter({ translator, gateway, activeProject: mutableProject('devia/app'), ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('/clean', replies));
    expect(reset).toEqual(['devia/app']);
    expect(replies[0]).toContain('reiniciada');
  });

  it('rejects unknown commands', async () => {
    const router = createCommandRouter({ translator, gateway: new RunGateway(), activeProject: mutableProject('p'), ports: fakePorts() });
    const replies: string[] = [];
    await router(makeMsg('/wat now', replies));
    expect(replies[0]).toContain('no reconocido');
  });

  it('/exec is blocked when shell is disabled', async () => {
    const runShell = vi.fn();
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({ allowShell: () => false, runShell }),
    });
    const replies: string[] = [];
    await router(makeMsg('/exec ls', replies));
    expect(replies[0]).toContain('desactivados');
    expect(runShell).not.toHaveBeenCalled();
  });

  it('/exec and ! run the command when shell is enabled', async () => {
    const runShell = vi.fn(async () => ({ code: 0, output: 'file1\nfile2', timedOut: false }));
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject('devia/app'),
      ports: fakePorts({ allowShell: () => true, runShell }),
    });
    const replies: string[] = [];
    await router(makeMsg('!ls -la', replies));
    expect(runShell).toHaveBeenCalledWith('devia/app', 'ls -la');
    expect(replies.at(-1)).toContain('file1');
    expect(replies.at(-1)).toContain('código 0');
  });

  it('/mode changes the permission mode used for submissions', async () => {
    const gateway = new RunGateway();
    const modes: Array<string | undefined> = [];
    gateway.bindSubmit((_p, _t, opts) => { modes.push(opts?.mode); return { queued: false }; });
    const router = createCommandRouter({ translator,
      gateway, activeProject: mutableProject('devia/app'), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9,
    });
    const replies: string[] = [];
    await router(makeMsg('/mode yolo', replies));
    expect(replies[0]).toContain('yolo');
    await router(makeMsg('haz algo', replies));
    expect(modes).toEqual(['apply-yolo']);
  });

  it('shares the run mode with the desktop store: defaults to plan, /mode and /status use it', async () => {
    const gateway = new RunGateway();
    const modes: Array<string | undefined> = [];
    gateway.bindSubmit((_p, _t, opts) => { modes.push(opts?.mode); return { queued: false }; });
    const runModes = new RunModeStore();
    const router = createCommandRouter({ translator,
      gateway, runModes, activeProject: mutableProject('devia/app'), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9,
    });
    const replies: string[] = [];
    await router(makeMsg('arregla el bug', replies));
    expect(modes).toEqual(['plan']);

    runModes.set('devia/app', 'apply', 'desktop'); // changed from the app
    await router(makeMsg('/status', replies));
    expect(replies.at(-1)).toContain('apply');

    await router(makeMsg('/mode yolo', replies));
    expect(runModes.get('devia/app')).toBe('apply-yolo');
  });

  it('a leading plan/execute keyword switches the shared mode (execute only from plan)', async () => {
    const gateway = new RunGateway();
    const modes: Array<string | undefined> = [];
    gateway.bindSubmit((_p, _t, opts) => { modes.push(opts?.mode); return { queued: false }; });
    const runModes = new RunModeStore();
    const router = createCommandRouter({ translator,
      gateway, runModes, activeProject: mutableProject('devia/app'), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9,
    });
    const replies: string[] = [];
    await router(makeMsg('ejecuta el plan', replies));
    expect(runModes.get('devia/app')).toBe('apply');
    await router(makeMsg('ejecuta otra cosa', replies));
    expect(runModes.get('devia/app')).toBe('apply');
    await router(makeMsg('analiza esto', replies));
    expect(runModes.get('devia/app')).toBe('plan');
    expect(modes).toEqual(['apply', 'apply', 'plan']);
  });

  it('/agent shows the active agent', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(), activeProject: mutableProject('p'), ports: fakePorts({ agentLabel: () => 'codex' }),
    });
    const replies: string[] = [];
    await router(makeMsg('/agent', replies));
    expect(replies[0]).toContain('codex');
  });

  it('/agent and /status ask for the agent OF THE ACTIVE PROJECT, and /agent points at the footer (S-53)', async () => {
    const agentLabel = vi.fn((project?: string) => (project === 'devia/app' ? 'codex' : 'claude'));
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(), activeProject: mutableProject('devia/app'), ports: fakePorts({ agentLabel }),
    });
    const replies: string[] = [];
    await router(makeMsg('/agent', replies));
    await router(makeMsg('/status', replies));
    expect(agentLabel).toHaveBeenNthCalledWith(1, 'devia/app');
    expect(agentLabel).toHaveBeenNthCalledWith(2, 'devia/app');
    expect(replies[0]).toContain('codex');
    expect(replies[0]).toContain('pie de la app');
    expect(replies[1]).toContain('codex');
  });

  it('/status without an active project still reports the default agent', async () => {
    const agentLabel = vi.fn(() => 'claude');
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(), activeProject: mutableProject(null), ports: fakePorts({ agentLabel }),
    });
    const replies: string[] = [];
    await router(makeMsg('/status', replies));
    expect(replies[0]).toContain('Agente: claude');
    expect(agentLabel).toHaveBeenCalledWith(undefined);
  });
});

describe('createCommandRouter — attachments', () => {
  it('saves the attachment and runs the caption pointing at the file', async () => {
    const gateway = new RunGateway();
    const submitted: Array<{ project: string; text: string }> = [];
    gateway.bindSubmit((project, text) => { submitted.push({ project, text }); return { queued: false }; });
    const saved: Array<{ name: string; mime: string }> = [];
    const router = createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject('Eviatech/devia'),
      ports: fakePorts({ saveAttachment: (p) => { saved.push({ name: p.name, mime: p.mime }); return `/saved/${p.name}`; } }),
      now: () => 0,
      heartbeatMs: 1e9,
    });
    const replies: string[] = [];
    await router({
      chatId: 1, text: 'describe la imagen', messageId: 1, date: 1,
      attachments: [{ name: 'a.jpg', mime: 'image/jpeg', kind: 'photo', buffer: new Uint8Array([1]).buffer }],
      reply: async (t: string) => { replies.push(t); },
    });
    expect(saved).toEqual([{ name: 'a.jpg', mime: 'image/jpeg' }]);
    expect(submitted[0]?.project).toBe('Eviatech/devia');
    expect(submitted[0]?.text).toContain('describe la imagen');
    expect(submitted[0]?.text).toContain('/saved/a.jpg');
    expect(submitted[0]?.text).toContain('Read');
  });

  it('warns when there is no active project for an attachment', async () => {
    const router = createCommandRouter({ translator,
      gateway: new RunGateway(),
      activeProject: mutableProject(null),
      ports: fakePorts({ saveAttachment: () => '/x' }),
    });
    const replies: string[] = [];
    await router({
      chatId: 1, text: 'x', messageId: 1, date: 1,
      attachments: [{ name: 'a.jpg', mime: 'image/jpeg', kind: 'photo', buffer: new Uint8Array([1]).buffer }],
      reply: async (t: string) => { replies.push(t); },
    });
    expect(replies[0]).toContain('No hay proyecto activo');
  });
});

describe('createCommandRouter — routine runs are silent (S-86)', () => {
  it('never mirrors, forwards or announces anything of a routine run, even with the mirror on', async () => {
    const gateway = new RunGateway();
    const pushed: string[] = [];
    createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject(null),
      ports: fakePorts(),
      now: () => 0,
      heartbeatMs: 1e9,
      pushChat: async (t) => { pushed.push(t); },
      mirrorDesktop: () => true,
    });
    const key = 'routine:r1:run1';
    gateway.publish({ type: 'start', project: key, text: 'haz la revisión' });
    gateway.publish({ type: 'output', project: key, line: assistantLine('Revisado') });
    gateway.publish({ type: 'end', project: key, code: 0 });
    await flush();
    expect(pushed).toEqual([]);
  });

  it('a normal project run is still mirrored in the same setup', async () => {
    const gateway = new RunGateway();
    const pushed: string[] = [];
    createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject(null),
      ports: fakePorts(),
      now: () => 0,
      heartbeatMs: 1e9,
      pushChat: async (t) => { pushed.push(t); },
      mirrorDesktop: () => true,
    });
    gateway.publish({ type: 'start', project: 'Eviatech/devia', text: 'hola' });
    expect(pushed[0]).toBe('👤 *[devia]* hola');
  });
});

describe('createCommandRouter — desktop → chat mirror', () => {
  it('mirrors a desktop-initiated run: user prompt + labelled agent reply', async () => {
    const gateway = new RunGateway();
    const pushed: string[] = [];
    createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject(null),
      ports: fakePorts(),
      now: () => 0,
      heartbeatMs: 1e9,
      pushChat: async (t) => { pushed.push(t); },
      mirrorDesktop: () => true,
    });

    // A run started from the app carries its text but no Telegram forwarder.
    gateway.publish({ type: 'start', project: 'Eviatech/devia', text: 'arregla el login' });
    expect(pushed[0]).toBe('👤 *[devia]* arregla el login');

    gateway.publish({ type: 'output', project: 'Eviatech/devia', line: assistantLine('Login arreglado') });
    gateway.publish({ type: 'end', project: 'Eviatech/devia', code: 0 });
    await flush();

    const last = pushed.at(-1) ?? '';
    expect(last).toContain('*[devia]*'); // project label always on the agent reply
    expect(last).toContain('Login arreglado');
    expect(last).toContain('Completado');
  });

  it('does not mirror when mirrorDesktop is off', async () => {
    const gateway = new RunGateway();
    const pushed: string[] = [];
    createCommandRouter({ translator,
      gateway, activeProject: mutableProject(null), ports: fakePorts(),
      pushChat: async (t) => { pushed.push(t); }, mirrorDesktop: () => false,
    });
    gateway.publish({ type: 'start', project: 'Eviatech/devia', text: 'algo' });
    gateway.publish({ type: 'end', project: 'Eviatech/devia', code: 0 });
    await flush();
    expect(pushed).toEqual([]);
  });

  it('does not double-mirror a Telegram-initiated run (no 👤 prompt push)', async () => {
    const gateway = new RunGateway();
    gateway.bindSubmit(() => ({ queued: false }));
    const replies: string[] = [];
    const pushed: string[] = [];
    const router = createCommandRouter({ translator,
      gateway, activeProject: mutableProject('Eviatech/devia'), ports: fakePorts(),
      now: () => 0, heartbeatMs: 1e9,
      pushChat: async (t) => { pushed.push(t); }, mirrorDesktop: () => true,
    });
    await router(makeMsg('haz algo', replies)); // registers a forwarder for the project
    gateway.publish({ type: 'start', project: 'Eviatech/devia', text: 'haz algo' });
    gateway.publish({ type: 'end', project: 'Eviatech/devia', code: 0 });
    await flush();

    expect(pushed.some((p) => p.startsWith('👤'))).toBe(false);
    expect(replies.at(-1)).toContain('*[devia]*'); // reply still labelled
  });
});

describe('createCommandRouter — files (S-32)', () => {
  const P = 'Eviatech/devia';

  function file(name: string, kind: OutboundFile['kind'], over: Partial<OutboundFile> = {}): OutboundFile {
    return { path: `/w/${name}`, name, size: 1000, mime: 'application/octet-stream', kind, source: 'tool', ...over };
  }

  type Sent = { op: 'text' | 'file' | 'files'; value: string };

  /** A chat message whose text and file uploads all land in one ordered log. */
  function fileMsg(text: string, log: Sent[], opts: {
    fail?: (names: string[]) => unknown;
    gate?: Promise<void>;
  } = {}): IncomingMessage {
    const upload = async (op: 'file' | 'files', files: readonly OutboundFile[]): Promise<void> => {
      await opts.gate;
      const names = files.map((f) => f.name);
      const err = opts.fail?.(names);
      if (err) throw err;
      log.push({ op, value: names.join(',') });
    };
    return {
      chatId: 1, text, messageId: 1, date: 1,
      reply: async (t) => { log.push({ op: 'text', value: t }); },
      replyFile: (f) => upload('file', [f]),
      replyFiles: (fs) => upload('files', fs),
    };
  }

  function setup(): { gateway: RunGateway; router: ReturnType<typeof createCommandRouter>; outcomes: string[] } {
    const gateway = new RunGateway();
    gateway.bindSubmit(() => ({ queued: false }));
    const outcomes: string[] = [];
    const router = createCommandRouter({ translator,
      gateway, activeProject: mutableProject(P), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9,
      onFileOutcome: (ctx, f, outcome) => outcomes.push(`${ctx.agentId ?? '-'}:${f.name}:${outcome}`),
    });
    return { gateway, router, outcomes };
  }

  const run = (gateway: RunGateway, files: OutboundFile[], end: { code: number | null; error?: string } = { code: 0 }): void => {
    gateway.publish({ type: 'start', project: P, agentId: 'claude' });
    gateway.publish({ type: 'output', project: P, line: assistantLine('Hecho') });
    for (const f of files) gateway.publish({ type: 'file', project: P, file: f });
    gateway.publish({ type: 'end', project: P, ...end });
  };

  it('sends the final text first, then the files, announcing them', async () => {
    const { gateway, router, outcomes } = setup();
    const log: Sent[] = [];
    await router(fileMsg('genera el informe', log));
    run(gateway, [file('informe.pdf', 'document')]);
    await flush();

    const ops = log.slice(1); // skip the "▶️ Ejecutando" ack
    expect(ops.map((o) => o.op)).toEqual(['text', 'file']);
    expect(ops[0]?.value).toContain('Hecho');
    expect(ops[0]?.value).toContain('📎 1 archivo(s) a continuación');
    expect(ops[1]?.value).toBe('informe.pdf');
    expect(outcomes).toEqual(['claude:informe.pdf:delivered']);
  });

  it('a run without files produces exactly the pre-S-32 reply', async () => {
    const { gateway, router } = setup();
    const log: Sent[] = [];
    await router(fileMsg('hola', log));
    run(gateway, []);
    await flush();
    expect(log.slice(1)).toEqual([{ op: 'text', value: '*[devia]*\nHecho\n\n✅ *Completado* (código 0)' }]);
  });

  it('groups 3 photos into one album and dedupes by path', async () => {
    const { gateway, router } = setup();
    const log: Sent[] = [];
    await router(fileMsg('fotos', log));
    const a = file('a.png', 'photo');
    run(gateway, [a, file('b.png', 'photo'), a, file('c.png', 'photo')]);
    await flush();
    expect(log.slice(2)).toEqual([{ op: 'files', value: 'a.png,b.png,c.png' }]);
    expect(log[1]?.value).toContain('📎 3 archivo(s)');
  });

  it('a photo and a pdf go as two separate uploads (albums are homogeneous)', async () => {
    const { gateway, router } = setup();
    const log: Sent[] = [];
    await router(fileMsg('x', log));
    run(gateway, [file('doc.pdf', 'document'), file('foto.png', 'photo')]);
    await flush();
    expect(log.slice(2)).toEqual([
      { op: 'file', value: 'foto.png' },
      { op: 'file', value: 'doc.pdf' },
    ]);
  });

  it('plans photo/video albums first, then documents, then audio, at most 10 per album', () => {
    const photos = Array.from({ length: 11 }, (_, i) => file(`p${i}.png`, 'photo'));
    const batches = planFileBatches([file('a.mp3', 'audio'), file('d.pdf', 'document'), ...photos, file('v.mp4', 'video')]);
    expect(batches.map((b) => b.map((f) => f.name).join(','))).toEqual([
      [...photos.slice(0, 10).map((f) => f.name)].join(','),
      'p10.png,v.mp4',
      'd.pdf',
      'a.mp3',
    ]);
  });

  it('reports per-file outcomes when only part of an album failed', async () => {
    const { gateway, router, outcomes } = setup();
    const log: Sent[] = [];
    const msg = fileMsg('x', log);
    msg.replyFiles = async (fs) => {
      const failed = fs.find((f) => f.name === 'b.png');
      if (failed) throw new PartialUploadError(new Map([[failed.path, new TelegramApiError('bad', { statusCode: 400 })]]));
    };
    await router(msg);
    run(gateway, [file('a.png', 'photo'), file('b.png', 'photo'), file('c.png', 'photo')]);
    await flush();
    expect(outcomes).toEqual([
      'claude:a.png:delivered',
      'claude:b.png:failed:http-400',
      'claude:c.png:delivered',
    ]);
    expect(log.at(-1)).toEqual({ op: 'text', value: '⚠️ No pude enviar: b.png (http-400)' });
  });

  it('reports a failed upload and keeps sending the rest', async () => {
    const { gateway, router, outcomes } = setup();
    const log: Sent[] = [];
    const fail = (names: string[]): unknown =>
      names.includes('informe.pdf') ? new TelegramApiError('too big', { statusCode: 413 })
        : names.includes('gone.mp3') ? Object.assign(new Error('x'), { code: 'ENOENT' })
          : undefined;
    await router(fileMsg('x', log, { fail }));
    run(gateway, [file('informe.pdf', 'document'), file('foto.png', 'photo'), file('gone.mp3', 'audio')]);
    await flush();

    expect(log.slice(2)).toEqual([
      { op: 'file', value: 'foto.png' },
      { op: 'text', value: '⚠️ No pude enviar: informe.pdf (http-413), gone.mp3 (not-found)' },
    ]);
    expect(outcomes).toEqual([
      'claude:foto.png:delivered',
      'claude:informe.pdf:failed:http-413',
      'claude:gone.mp3:failed:not-found',
    ]);
  });

  it('reports files the main process refused alongside upload failures', async () => {
    const { gateway, router } = setup();
    const log: Sent[] = [];
    await router(fileMsg('x', log));
    gateway.publish({ type: 'start', project: P });
    gateway.publish({ type: 'file_rejected', project: P, name: '.env', reason: 'secret', source: 'outbox' });
    gateway.publish({ type: 'end', project: P, code: 0 });
    await flush();
    expect(log[1]?.value).not.toContain('📎');
    expect(log.at(-1)).toEqual({ op: 'text', value: '⚠️ No pude enviar: .env (secret)' });
  });

  it('does not upload the files of a stopped run: one line, audited failed:stopped', async () => {
    const { gateway, router, outcomes } = setup();
    const log: Sent[] = [];
    await router(fileMsg('x', log));
    run(gateway, [file('r.pdf', 'document'), file('s.pdf', 'document')], { code: null, error: 'stopped' });
    await flush();
    expect(log[1]?.value).toContain('Detenido');
    expect(log[1]?.value).not.toContain('📎');
    expect(log.slice(2)).toEqual([{ op: 'text', value: '⏹️ Ejecución detenida: no envié 2 archivo(s)' }]);
    expect(outcomes).toEqual(['claude:r.pdf:failed:stopped', 'claude:s.pdf:failed:stopped']);
  });

  it('treats an end with cancelReason "user" (the runner\'s stop) as stopped', async () => {
    const { gateway, router, outcomes } = setup();
    const log: Sent[] = [];
    await router(fileMsg('x', log));
    gateway.publish({ type: 'start', project: P, agentId: 'claude' });
    gateway.publish({ type: 'file', project: P, file: file('r.pdf', 'document') });
    gateway.publish({ type: 'end', project: P, code: 1, error: 'Cancelado por ti.', cancelReason: 'user' } as RunEndEvent);
    await flush();
    expect(log[1]?.value).toContain('⏹️ *Detenido*');
    expect(log.some((o) => o.op === 'file')).toBe(false);
    expect(outcomes).toEqual(['claude:r.pdf:failed:stopped']);
  });

  it('S-54: an error end with a user reading tells the chat what happened and what to do, as plain text', async () => {
    const { gateway, router } = setup();
    const log: Sent[] = [];
    await router(fileMsg('x', log));
    gateway.publish({ type: 'start', project: P, agentId: 'pi' });
    gateway.publish({
      type: 'end',
      project: P,
      code: 1,
      error: 'OpenAI API error (401): raw',
      userError: {
        code: 'invalid_provider_key',
        title: 'La clave de openai no es válida',
        cause: 'PI usó su modelo por defecto. Revisa OPENAI_API_KEY o elige un modelo en Ajustes › Ejecución.',
        variant: 'default_env',
        params: { agent: 'PI', envVar: 'OPENAI_API_KEY' },
        actions: [],
        details: 'OpenAI API error (401): raw',
      },
    } as RunEndEvent);
    await flush();
    const text = log[log.length - 1]?.value ?? '';
    expect(text).toContain('❌ *Error*');
    expect(text).toContain('La clave de API del proveedor no es válida');
    expect(text).toContain('variable de entorno OPENAI API KEY');
    // Markdown-significant characters are stripped so Telegram never rejects the message.
    expect(text).not.toContain('OPENAI_API_KEY');
    expect(text).toContain('OpenAI API error (401): raw');
  });

  it('still sends the files of a run that ended in error', async () => {
    const { gateway, router, outcomes } = setup();
    const log: Sent[] = [];
    await router(fileMsg('x', log));
    run(gateway, [file('r.pdf', 'document')], { code: 1, error: 'boom' });
    await flush();
    expect(log[1]?.value).toContain('❌ *Error* (boom)');
    expect(log[2]).toEqual({ op: 'file', value: 'r.pdf' });
    expect(outcomes).toEqual(['claude:r.pdf:delivered']);
  });

  it('the desktop mirror uploads through pushChatFile(s)', async () => {
    const gateway = new RunGateway();
    const pushed: string[] = [];
    createCommandRouter({ translator,
      gateway, activeProject: mutableProject(null), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9,
      pushChat: async (t) => { pushed.push(t); },
      pushChatFile: async (f) => { pushed.push(`file:${f.name}`); },
      pushChatFiles: async (fs) => { pushed.push(`files:${fs.map((f) => f.name).join(',')}`); },
      mirrorDesktop: () => true,
    });
    gateway.publish({ type: 'start', project: P, text: 'informe' });
    gateway.publish({ type: 'file', project: P, file: file('a.pdf', 'document') });
    gateway.publish({ type: 'file', project: P, file: file('b.pdf', 'document') });
    gateway.publish({ type: 'end', project: P, code: 0 });
    await flush();
    expect(pushed.at(-1)).toBe('files:a.pdf,b.pdf');
    expect(pushed.at(-2)).toContain('📎 2 archivo(s)');
  });

  it('the desktop mirror audits failed:not-connected when the bot is disconnected', async () => {
    const gateway = new RunGateway();
    const controller = new TelegramController({ translator: testTranslator(),
      config: { get: () => ({ ...DEFAULT_CONFIG }), set: () => undefined } as unknown as ConfigRepository,
      emitStatus: () => undefined,
    });
    const outcomes: string[] = [];
    createCommandRouter({ translator,
      gateway, activeProject: mutableProject(null), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9,
      pushChat: (t) => controller.push(t),
      pushChatFile: (f) => controller.pushFile(f),
      pushChatFiles: (fs) => controller.pushFiles(fs),
      onFileOutcome: (_ctx, f, outcome) => outcomes.push(`${f.name}:${outcome}`),
      mirrorDesktop: () => true,
    });
    gateway.publish({ type: 'start', project: P, text: 'informe' });
    gateway.publish({ type: 'file', project: P, file: file('a.pdf', 'document') });
    gateway.publish({ type: 'file', project: P, file: file('b.png', 'photo') });
    gateway.publish({ type: 'end', project: P, code: 0 });
    await flush();
    expect(outcomes).toEqual(['b.png:failed:not-connected', 'a.pdf:failed:not-connected']);
  });

  it('disposes the forwarder only after the uploads finish', async () => {
    const dispose = vi.spyOn(RunForwarder.prototype, 'dispose');
    try {
      const { gateway, router } = setup();
      const log: Sent[] = [];
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      await router(fileMsg('x', log, { gate }));
      run(gateway, [file('r.pdf', 'document')]);
      await flush();
      expect(dispose).not.toHaveBeenCalled();
      expect(log.some((o) => o.op === 'file')).toBe(false);

      release();
      await flush();
      expect(log.at(-1)).toEqual({ op: 'file', value: 'r.pdf' });
      expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      dispose.mockRestore();
    }
  });

  it('a second run that ends while the first is uploading replies after its files', async () => {
    const { gateway, router } = setup();
    const log: Sent[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    await router(fileMsg('uno', log, { gate }));
    run(gateway, [file('r.pdf', 'document')]);
    await flush();

    await router(fileMsg('dos', log));
    gateway.publish({ type: 'start', project: P });
    gateway.publish({ type: 'output', project: P, line: assistantLine('Segunda') });
    gateway.publish({ type: 'end', project: P, code: 0 });
    await flush();
    expect(log.some((o) => o.value.includes('Segunda'))).toBe(false);

    release();
    await flush();
    await flush();
    const fileIdx = log.findIndex((o) => o.op === 'file');
    const secondIdx = log.findIndex((o) => o.value.includes('Segunda'));
    expect(fileIdx).toBeGreaterThan(-1);
    expect(secondIdx).toBeGreaterThan(fileIdx);
  });

  it('ignores file events when the chat cannot receive files (no 📎 line)', async () => {
    const { gateway, router } = setup();
    const replies: string[] = [];
    await router(makeMsg('x', replies));
    run(gateway, [file('r.pdf', 'document')]);
    await flush();
    expect(replies.at(-1)).not.toContain('📎');
  });
});

describe('ConfigActiveProjectStore', () => {
  function cfgRepo(lastProjectPath?: string): ConfigRepository {
    const cfg: DeviaConfig = { ...DEFAULT_CONFIG, ...(lastProjectPath !== undefined && { lastProjectPath }) };
    return {
      get: () => cfg,
      set: (p: Partial<DeviaConfig>) => Object.assign(cfg, p),
      reload: () => cfg,
      hasWorkspace: () => true,
      configPath: () => '/tmp/c.json',
      deviaDir: () => '/tmp/.devia-app',
    } as ConfigRepository;
  }

  it('/use persists lastProjectPath (so the app picks up the same project)', () => {
    const repo = cfgRepo('devia/app');
    const store = new ConfigActiveProjectStore(repo);
    expect(store.get()).toBe('devia/app');
    store.set('other/proj');
    expect(repo.get().lastProjectPath).toBe('other/proj');
    expect(store.get()).toBe('other/proj');
  });

  it('reflects a project selected in the app (lastProjectPath changed externally)', () => {
    const repo = cfgRepo('devia/app');
    const store = new ConfigActiveProjectStore(repo);
    repo.set({ lastProjectPath: 'picked/in/app' });
    expect(store.get()).toBe('picked/in/app');
  });

  it('returns null when no project is known', () => {
    expect(new ConfigActiveProjectStore(cfgRepo()).get()).toBeNull();
  });
});

describe('createCommandRouter — assignment question and workers (S-56 T12)', () => {
  const QUESTION = buildAssignQuestion(['implementer', 'reviewer'], ['claude', 'pi', 'opencode'], 'claude');
  const PROJECT = 'devia/app';

  async function setupRun(over: Partial<RemoteCommandPorts> = {}) {
    const gateway = new RunGateway();
    const submitted: string[] = [];
    gateway.bindSubmit((_p, text) => { submitted.push(text); return { queued: false }; });
    const answers: Array<{ project: string; callId: string; text: string }> = [];
    gateway.bindToolResult((project, callId, text) => answers.push({ project, callId, text }));
    const router = createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject(PROJECT),
      ports: fakePorts(over),
      now: () => 0,
      heartbeatMs: 10_000_000,
    });
    const replies: string[] = [];
    await router(makeMsg('haz un plan', replies));
    await flush();
    gateway.publish({ type: 'start', project: PROJECT, runId: 'r1' as never });
    const ask = (): void =>
      gateway.publish({ type: 'ask', project: PROJECT, runId: 'r1' as never, callId: 'call-1', tool: 'assign_agents', card: { tool: 'assign_agents', steps: [] }, assign: { question: QUESTION, mainAgentId: 'claude' } });
    return { gateway, router, replies, submitted, answers, ask };
  }
  const say = async (t: Awaited<ReturnType<typeof setupRun>>, text: string): Promise<string[]> => {
    const out: string[] = [];
    await t.router(makeMsg(text, out));
    await flush();
    return out;
  };

  it('asks the user the question as plain text in the chat of the run', async () => {
    const t = await setupRun();
    t.ask();
    await flush();
    const text = t.replies.join('\n');
    expect(text).toContain('Elige si quieres el desarrollo en multi agente:');
    expect(text).toContain('1 Tareas de desarrollo: a) Agente principal (claude), b) pi, c) opencode');
    expect(text).toContain('2 Tareas de revisión');
  });

  it('answers the blocked tool with the reply, without starting a new run', async () => {
    const t = await setupRun();
    t.ask();
    await flush();
    const out = await say(t, '1. b\n2. c');
    expect(t.answers).toEqual([{ project: PROJECT, callId: 'call-1', text: '1. b\n2. c' }]);
    expect(out.join('\n')).toContain('✅');
    expect(t.submitted).toEqual(['haz un plan']);
  });

  it('asks again for ONLY the missing line, and accepts it in a later message', async () => {
    const t = await setupRun();
    t.ask();
    await flush();
    const first = await say(t, '1. b');
    expect(t.answers).toEqual([]);
    const retry = first.join('\n');
    expect(retry).toContain('No entendí');
    expect(retry).toContain('2 Tareas de revisión');
    expect(retry).not.toContain('Tareas de desarrollo');

    await say(t, '2. c');
    expect(t.answers).toEqual([{ project: PROJECT, callId: 'call-1', text: '1. b\n2. c' }]);
  });

  it('keeps the question open for text that is not an answer, instead of running it as an instruction', async () => {
    const t = await setupRun();
    t.ask();
    await flush();
    const out = await say(t, 'hola, ¿qué tal?');
    expect(t.answers).toEqual([]);
    expect(t.submitted).toEqual(['haz un plan']);
    expect(out.join('\n')).toContain('Elige si quieres el desarrollo en multi agente:');
  });

  it('lets the user skip the question: every role stays with the main agent', async () => {
    const t = await setupRun();
    t.ask();
    await flush();
    await say(t, 'saltar');
    expect(t.answers).toEqual([{ project: PROJECT, callId: 'call-1', text: '1. a\n2. a' }]);
  });

  it('forgets a pending question when its run ends: the next message is an instruction again', async () => {
    const t = await setupRun();
    t.ask();
    await flush();
    t.gateway.publish({ type: 'end', project: PROJECT, runId: 'r1' as never, code: 0 });
    await flush();
    await say(t, '1. b');
    expect(t.answers).toEqual([]);
    expect(t.submitted).toEqual(['haz un plan', '1. b']);
  });

  const worker = (over: Partial<WorkerRun> = {}): WorkerRun => ({
    id: 'W-1', parentKey: PROJECT, turnId: 't', taskId: 'T-1', role: 'implementer', agentId: 'pi', runKey: 'k', state: 'running', ...over,
  });

  it('says one short line per worker when it ends, and nothing while it runs', async () => {
    const t = await setupRun();
    t.gateway.publish({ type: 'worker', project: PROJECT, worker: worker({ state: 'queued' }) });
    t.gateway.publish({ type: 'worker', project: PROJECT, worker: worker({ state: 'running' }) });
    await flush();
    const before = t.replies.length;
    t.gateway.publish({ type: 'worker', project: PROJECT, worker: worker({ state: 'done', status: 'DONE' }) });
    t.gateway.publish({ type: 'worker', project: PROJECT, worker: worker({ state: 'done', status: 'DONE' }) });
    await flush();
    expect(t.replies.slice(before)).toEqual(['A · pi · desarrollo · T-1: DONE']);
  });

  it('announces a checkpoint suggestion once, to the chat that owns the project', async () => {
    const t = await setupRun();
    await flush();
    const before = t.replies.length;
    const event = { type: 'checkpoint' as const, project: PROJECT, checkpointId: 'c1', boundary: 'task_closed' as const, contextPercent: 62, specId: 'S-9', taskId: 'T-12' };
    t.gateway.publish(event);
    t.gateway.publish(event);
    await flush();
    const lines = t.replies.slice(before);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('T-12');
    expect(lines[0]).toContain('62 %');
  });

  it('says nothing about a checkpoint for a project no chat is driving', async () => {
    const t = await setupRun();
    await flush();
    const before = t.replies.length;
    t.gateway.publish({ type: 'checkpoint', project: 'another-project', checkpointId: 'c2', boundary: 'spec_done', contextPercent: null, specId: 'S-1' });
    await flush();
    expect(t.replies.slice(before)).toEqual([]);
  });

  it('announces a guard hit to the chat that owns the project, with no call content', async () => {
    const t = await setupRun();
    await flush();
    const before = t.replies.length;
    t.gateway.publish({ type: 'guard', project: PROJECT, runId: 'run-1' as never, ruleId: 'force-push', action: 'warn', description: 'A git push with --force', agentId: 'claude', tool: 'Bash' });
    await flush();
    const lines = t.replies.slice(before);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('force-push');
  });

  it('says nothing about a guard hit for a project no chat is driving', async () => {
    const t = await setupRun();
    await flush();
    const before = t.replies.length;
    t.gateway.publish({ type: 'guard', project: 'another-project', runId: 'run-1' as never, ruleId: 'force-push', action: 'warn', description: 'x', agentId: 'claude', tool: 'Bash' });
    await flush();
    expect(t.replies.slice(before)).toEqual([]);
  });

  it('announces a repeating guard three times, then once as repeated, then stays silent', async () => {
    const t = await setupRun();
    await flush();
    const before = t.replies.length;
    for (let i = 0; i < 8; i += 1) {
      t.gateway.publish({ type: 'guard', project: PROJECT, runId: 'run-1' as never, ruleId: 'hard-reset', action: 'warn', description: 'x', agentId: 'claude', tool: 'Bash' });
    }
    await flush();
    const lines = t.replies.slice(before);
    expect(lines).toHaveLength(4);
    expect(lines[3]).toMatch(/se repite/);
  });

  it('counts repeats per run: a new run announces again', async () => {
    const t = await setupRun();
    await flush();
    const before = t.replies.length;
    for (const runId of ['run-1', 'run-2']) {
      t.gateway.publish({ type: 'guard', project: PROJECT, runId: runId as never, ruleId: 'hard-reset', action: 'warn', description: 'x', agentId: 'claude', tool: 'Bash' });
    }
    await flush();
    expect(t.replies.slice(before)).toHaveLength(2);
  });

  it('reports a failed or cancelled worker plainly', async () => {
    const t = await setupRun();
    t.gateway.publish({ type: 'worker', project: PROJECT, worker: worker({ id: 'W-2', taskId: 'T-2', state: 'failed' }) });
    t.gateway.publish({ type: 'worker', project: PROJECT, worker: worker({ id: 'W-3', taskId: 'T-3', role: 'reviewer', state: 'cancelled' }) });
    await flush();
    const text = t.replies.join('\n');
    expect(text).toContain('A · pi · desarrollo · T-2: falló');
    expect(text).toContain('A · pi · revisión · T-3: cancelado');
  });

  describe('/subagents and /killsub', () => {
    const list = vi.fn((): WorkerRun[] => [worker(), worker({ id: 'W-2', taskId: 'T-2', role: 'reviewer', state: 'queued' })]);
    const cancel = vi.fn(() => true);
    const cancelAll = vi.fn(() => 2);
    const ports = { workers: { list, cancel, cancelAll } };

    it('lists the live workers of the active project', async () => {
      const t = await setupRun(ports);
      const out = (await say(t, '/subagents')).join('\n');
      expect(list).toHaveBeenCalledWith(PROJECT);
      expect(out).toContain('W-1');
      expect(out).toContain('desarrollo');
      expect(out).toContain('T-2');
    });

    it('says so when there are none', async () => {
      const t = await setupRun({ workers: { list: () => [], cancel, cancelAll } });
      expect((await say(t, '/subagents')).join('\n')).toMatch(/No hay workers/);
    });

    it('cancels one worker by id, or all of the project', async () => {
      const t = await setupRun(ports);
      await say(t, '/killsub W-1');
      expect(cancel).toHaveBeenCalledWith('W-1');
      const out = (await say(t, '/killsub all')).join('\n');
      expect(cancelAll).toHaveBeenCalledWith(PROJECT);
      expect(out).toContain('2');
    });

    it('asks for an argument, and degrades when workers are not wired', async () => {
      const t = await setupRun(ports);
      expect((await say(t, '/killsub')).join('\n')).toMatch(/Uso:/);
      const bare = await setupRun();
      expect((await say(bare, '/subagents')).join('\n')).toMatch(/no están disponibles/);
    });

    it('/stop and /clean cancel the controller\'s workers too', async () => {
      cancelAll.mockClear();
      const t = await setupRun(ports);
      await say(t, '/stop');
      await say(t, '/clean');
      expect(cancelAll).toHaveBeenCalledTimes(2);
    });
  });

  it('lists the new commands in the help and the Telegram menu', () => {
    const names = REMOTE_COMMANDS.map((c) => c.command);
    expect(names).toContain('subagents');
    expect(names).toContain('killsub');
  });
});

describe('createCommandRouter — cards as buttons (S-76)', () => {
  const PROJECT = 'devia/app';

  async function setup(withCards: boolean) {
    const gateway = new RunGateway();
    const submitted: Array<{ project: string; text: string }> = [];
    gateway.bindSubmit((project, text) => { submitted.push({ project, text }); return { queued: false }; });
    const answers: Array<{ project: string; callId: string; text: string }> = [];
    gateway.bindToolResult((project, callId, text) => answers.push({ project, callId, text }));
    const sent: Array<{ text: string; keyboard: Array<Array<{ text: string; callback_data: string }>> }> = [];
    const edits: Array<{ id: number; text: string }> = [];
    const router = createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject(PROJECT),
      ports: fakePorts(),
      now: () => 0,
      heartbeatMs: 10_000_000,
      pushChat: async () => undefined,
      ...(withCards && {
        cards: {
          send: async (text: string, keyboard: Array<Array<{ text: string; callback_data: string }>>) => {
            sent.push({ text, keyboard });
            return 77;
          },
          edit: async (id: number, text: string) => void edits.push({ id, text }),
        },
      }),
    });
    const replies: string[] = [];
    await router(makeMsg('haz algo', replies));
    await flush();
    gateway.publish({ type: 'start', project: PROJECT, runId: 'r1' as never });
    const ask = (): void =>
      gateway.publish({
        type: 'ask',
        project: PROJECT,
        runId: 'r1' as never,
        callId: 'call-1',
        tool: 'ask_user',
        card: buildAskUserCard({ questions: [{ question: '¿Cuál?', options: [{ label: 'A' }, { label: 'B' }] }] }),
      });
    const tapOf = (messageId: number, data: string) => {
      const toasts: Array<string | undefined> = [];
      return { cb: { id: 'cb', messageId, data, answer: async (t?: string) => void toasts.push(t) }, toasts };
    };
    return { gateway, router, replies, answers, submitted, sent, edits, ask, tapOf };
  }

  it('draws an ask_user card as inline buttons and answers the run when one is tapped', async () => {
    const t = await setup(true);
    t.ask();
    await flush();
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]?.keyboard.map((r) => r[0]?.text)).toEqual(['A', 'B', '✏️ Otra…']);
    await t.router.handleCallback(t.tapOf(77, t.sent[0]?.keyboard[1]?.[0]?.callback_data ?? '').cb);
    expect(t.answers).toEqual([{ project: PROJECT, callId: 'call-1', text: 'B' }]);
  });

  it('asks as a numbered list when there is no button transport, and a typed number answers', async () => {
    const t = await setup(false);
    t.ask();
    await flush();
    expect(t.replies.at(-1)).toContain('1. A');
    const out: string[] = [];
    await t.router(makeMsg('2', out));
    await flush();
    expect(t.answers).toEqual([{ project: PROJECT, callId: 'call-1', text: 'B' }]);
    expect(out).toEqual([]);
  });

  it('does not start a new instruction from the text that answers a card', async () => {
    const t = await setup(true);
    t.ask();
    await flush();
    await t.router.handleCallback(t.tapOf(77, t.sent[0]?.keyboard.at(-1)?.[0]?.callback_data ?? '').cb);
    await t.router(makeMsg('mi propia respuesta', []));
    await flush();
    expect(t.answers).toEqual([{ project: PROJECT, callId: 'call-1', text: 'mi propia respuesta' }]);
  });

  it('S-81: keeps the card tappable when the run ends on its own, and a tap continues the session', async () => {
    const t = await setup(true);
    t.ask();
    await flush();
    t.submitted.length = 0;
    t.gateway.publish({ type: 'end', project: PROJECT, runId: 'r1' as never, code: 0 });
    await flush();
    expect(t.edits.at(-1)?.text).toContain('El agente se detuvo');
    await t.router.handleCallback(t.tapOf(77, t.sent[0]?.keyboard[1]?.[0]?.callback_data ?? '').cb);
    await flush();
    expect(t.answers).toEqual([]);
    expect(t.submitted).toEqual([{ project: PROJECT, text: 'Mi respuesta a tu pregunta «¿Cuál?»: B' }]);
  });

  const timedOut = { type: 'end', project: PROJECT, runId: 'r1' as never, code: 1, error: 'Cancelado: no respondiste a la pregunta en 5 minutos.', cancelReason: 'question_timeout' } as RunEndEvent;

  it('S-102: a run stopped waiting for a card says nothing, the card is what stays', async () => {
    const t = await setup(true);
    t.ask();
    await flush();
    const before = t.replies.length;
    t.gateway.publish(timedOut);
    await flush();
    expect(t.replies.slice(before)).toEqual([]);
    expect(t.edits.at(-1)?.text).toContain('El agente se detuvo');
  });

  it('S-102: without a card in the chat the timeout is still reported', async () => {
    const t = await setup(true);
    t.gateway.publish(timedOut);
    await flush();
    expect(t.replies.at(-1)).toContain('Error');
  });

  it('S-81: a busy rejection does not close or orphan the live card', async () => {
    const t = await setup(true);
    t.ask();
    await flush();
    t.gateway.publish({ type: 'end', project: PROJECT, code: null, error: 'busy' });
    await flush();
    await t.router.handleCallback(t.tapOf(77, t.sent[0]?.keyboard[1]?.[0]?.callback_data ?? '').cb);
    expect(t.answers).toEqual([{ project: PROJECT, callId: 'call-1', text: 'B' }]);
  });

  it('expires the card when the user stops the run and rejects a later tap', async () => {
    const t = await setup(true);
    t.ask();
    await flush();
    t.gateway.publish({ type: 'end', project: PROJECT, runId: 'r1' as never, code: 1, error: 'stopped', cancelReason: 'user' } as RunEndEvent);
    await flush();
    expect(t.edits.at(-1)?.text).toContain('Caducada');
    const { cb, toasts } = t.tapOf(77, t.sent[0]?.keyboard[0]?.[0]?.callback_data ?? '');
    await t.router.handleCallback(cb);
    expect(toasts).toEqual(['Esta pregunta ya no está activa']);
    expect(t.answers).toEqual([]);
  });

  it('keeps the text form of the assignment question when there is no button transport', async () => {
    const t = await setup(false);
    const question = buildAssignQuestion(['implementer'], ['claude', 'pi'], 'claude');
    t.gateway.publish({
      type: 'ask',
      project: PROJECT,
      runId: 'r1' as never,
      callId: 'call-2',
      tool: 'assign_agents',
      card: buildAssignCard(question, 'claude', translator.t),
      assign: { question, mainAgentId: 'claude' },
    });
    await flush();
    expect(t.replies.at(-1)).toContain('Responde con la letra de cada línea');
  });

  it('S-77: draws the card of a run started on the desktop, which has no chat forwarder', async () => {
    const gateway = new RunGateway();
    const sent: string[] = [];
    const answers: string[] = [];
    gateway.bindToolResult((_p, _c, text) => answers.push(text));
    const router = createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject(PROJECT),
      ports: fakePorts(),
      now: () => 0,
      heartbeatMs: 10_000_000,
      cards: { send: async (text: string) => { sent.push(text); return 5; }, edit: async () => undefined },
    });
    gateway.publish({
      type: 'ask',
      project: PROJECT,
      runId: 'r9' as never,
      callId: 'call-d',
      tool: 'ask_user',
      card: buildAskUserCard({ questions: [{ question: '¿Desde el escritorio?', options: [{ label: 'Sí' }] }] }),
    });
    await flush();
    expect(sent).toEqual(['¿Desde el escritorio?']);
    expect(typeof router.handleCallback).toBe('function');
    expect(answers).toEqual([]);
  });

  it('S-77: without a button transport a desktop run is not announced in the chat', async () => {
    const gateway = new RunGateway();
    const pushed: string[] = [];
    createCommandRouter({ translator,
      gateway,
      activeProject: mutableProject(PROJECT),
      ports: fakePorts(),
      now: () => 0,
      heartbeatMs: 10_000_000,
      pushChat: async (t) => void pushed.push(t),
    });
    gateway.publish({
      type: 'ask', project: PROJECT, runId: 'r9' as never, callId: 'call-d', tool: 'ask_user',
      card: buildAskUserCard('¿Hola?'),
    });
    await flush();
    expect(pushed).toEqual([]);
  });

  it('S-77: the desktop answering closes the card in the chat, and a chat answer does not edit it twice', async () => {
    const t = await setup(true);
    t.ask();
    await flush();
    t.gateway.publish({ type: 'answered', project: PROJECT, runId: 'r1' as never, callId: 'call-1', by: 'remote' });
    await flush();
    expect(t.edits).toEqual([]);
    t.gateway.publish({ type: 'answered', project: PROJECT, runId: 'r1' as never, callId: 'call-1', by: 'desktop' });
    await flush();
    expect(t.edits.at(-1)?.text).toContain('Respondida en Devia');
  });
});


describe('createCommandRouter — Claude login renewal (S-80)', () => {
  const P = 'Eviatech/devia';
  const URL = 'https://claude.com/cai/oauth/authorize?code=true&state=abc';
  const CODE = 'AbCdEfGhIjKlMnOpQrStUv#1234567890abcdefghij';
  const EXPIRED = {
    code: 'login_expired',
    title: 'Tu sesión de Claude ha caducado',
    cause: 'Inicia sesión de nuevo.',
    actions: [],
    details: 'Failed to authenticate: this login reached its time limit',
  };

  function setup(opts: { withPort?: boolean } = {}) {
    const gateway = new RunGateway();
    const submitted: string[] = [];
    gateway.bindSubmit((_p, t) => { submitted.push(t); return { queued: false }; });
    const login = {
      start: vi.fn(async (): Promise<{ ok: true; url: string; sessionId: string } | { ok: false; error: string }> => ({ ok: true, url: URL, sessionId: 'sid-1' })),
      submitCode: vi.fn(async (_sessionId: string, _code: string): Promise<{ ok: true } | { ok: false; error: string }> => ({ ok: true })),
      cancel: vi.fn(),
    };
    const active = mutableProject(P);
    const router = createCommandRouter({ translator,
      gateway, activeProject: active, ports: fakePorts(), now: () => 0, heartbeatMs: 1e9,
      ...(opts.withPort !== false && { claudeLogin: login as never }),
    });
    const replies: string[] = [];
    const deleted = vi.fn(async () => true);
    const msg = (text: string): IncomingMessage => ({
      chatId: 1, text, messageId: 1, date: 1,
      reply: async (t: string) => { replies.push(t); },
      deleteSelf: deleted,
    });
    const end = async (userError?: typeof EXPIRED, project = P): Promise<void> => {
      gateway.publish({ type: 'start', project, agentId: 'claude' });
      gateway.publish({ type: 'end', project, code: 1, error: 'Failed to authenticate', ...(userError && { userError }) } as RunEndEvent);
      await flush();
    };
    return { router, login, replies, submitted, deleted, msg, end, active };
  }

  it('a remote run that fails with login_expired sends the sign-in link and asks for the code', async () => {
    const { router, login, replies, msg, end } = setup();
    await router(msg('haz X'));
    await end(EXPIRED);
    expect(login.start).toHaveBeenCalledOnce();
    const text = replies.join('\n');
    expect(text).toContain(URL);
    expect(text.toLowerCase()).toContain('cancelar');
  });

  it('takes the next plain message as the code, deletes it, and re-runs the failed instruction', async () => {
    const { router, login, replies, submitted, deleted, msg, end } = setup();
    await router(msg('haz X'));
    await end(EXPIRED);
    await router(msg(CODE));
    expect(login.submitCode).toHaveBeenCalledWith('sid-1', CODE);
    expect(deleted).toHaveBeenCalledOnce();
    expect(submitted).toEqual(['haz X', 'haz X']);
    expect(submitted).not.toContain(CODE);
    expect(replies.join('\n')).toContain('✅');
  });

  it('keeps going when Telegram refuses to delete the code message', async () => {
    const { router, login, deleted, submitted, msg, end } = setup();
    deleted.mockRejectedValue(new Error('cannot delete'));
    await router(msg('haz X'));
    await end(EXPIRED);
    await router(msg(CODE));
    expect(login.submitCode).toHaveBeenCalledWith('sid-1', CODE);
    expect(submitted).toEqual(['haz X', 'haz X']);
  });

  it('says a rejected code was not accepted and sends a fresh link', async () => {
    const { router, login, replies, msg, end } = setup();
    login.submitCode.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    await router(msg('haz X'));
    await end(EXPIRED);
    await router(msg('wrong'));
    expect(replies.join('\n')).toContain('no se aceptó');
    expect(login.start).toHaveBeenCalledTimes(2);
    await router(msg(CODE));
    expect(login.submitCode).toHaveBeenLastCalledWith('sid-1', CODE);
  });

  it('"cancelar" cancels the login and goes back to normal instructions', async () => {
    const { router, login, submitted, msg, end } = setup();
    await router(msg('haz X'));
    await end(EXPIRED);
    await router(msg('cancelar'));
    expect(login.cancel).toHaveBeenCalledOnce();
    expect(login.cancel).toHaveBeenCalledWith('sid-1');
    expect(login.submitCode).not.toHaveBeenCalled();
    await router(msg('otra cosa'));
    expect(submitted).toEqual(['haz X', 'otra cosa']);
  });

  it('a /command while waiting for the code is handled as a command, not as the code', async () => {
    const { router, login, replies, msg, end } = setup();
    await router(msg('haz X'));
    await end(EXPIRED);
    await router(msg('/help'));
    expect(login.submitCode).not.toHaveBeenCalled();
    expect(replies.join('\n')).toContain('control remoto');
  });

  it('gives the plain reason and keeps nothing pending when the login cannot start', async () => {
    const { router, login, replies, submitted, msg, end } = setup();
    login.start.mockResolvedValue({ ok: false, error: 'not_installed' });
    await router(msg('haz X'));
    await end(EXPIRED);
    expect(replies.join('\n')).toContain('no está instalado');
    await router(msg('siguiente'));
    expect(login.submitCode).not.toHaveBeenCalled();
    expect(submitted).toEqual(['haz X', 'siguiente']);
  });

  it('does nothing extra for other errors, for runs started elsewhere, or without the port', async () => {
    const a = setup();
    await a.router(a.msg('haz X'));
    await a.end({ ...EXPIRED, code: 'transient' });
    expect(a.login.start).not.toHaveBeenCalled();

    const b = setup();
    await b.end(EXPIRED);
    expect(b.login.start).not.toHaveBeenCalled();

    const c = setup({ withPort: false });
    await c.router(c.msg('haz X'));
    await c.end(EXPIRED);
    await c.router(c.msg('siguiente'));
    expect(c.submitted).toEqual(['haz X', 'siguiente']);
  });
  it('a second failure while a login is pending waits for the same code instead of starting another login (the code is never an instruction)', async () => {
    const { router, login, replies, submitted, msg, end, active } = setup();
    await router(msg('haz X'));
    active.set('Eviatech/other');
    await router(msg('haz Y'));
    await end(EXPIRED, P);
    await end(EXPIRED, 'Eviatech/other');
    expect(login.start).toHaveBeenCalledOnce();
    expect(replies.join('\n')).toContain('mismo código');
    await router(msg(CODE));
    expect(login.submitCode).toHaveBeenCalledOnce();
    expect(login.submitCode).toHaveBeenCalledWith('sid-1', CODE);
    expect(submitted).not.toContain(CODE);
    expect(submitted).toEqual(['haz X', 'haz Y', 'haz X', 'haz Y']);
  });

  it('a stale pending login does not swallow the next message: it runs as an instruction and is not deleted', async () => {
    const { router, login, deleted, submitted, msg, end } = setup();
    login.submitCode.mockResolvedValueOnce({ ok: false, error: 'no_session' });
    await router(msg('haz X'));
    await end(EXPIRED);
    await router(msg('una instrucción de verdad'));
    expect(submitted).toEqual(['haz X', 'una instrucción de verdad']);
    expect(deleted).not.toHaveBeenCalled();
    await router(msg('y otra'));
    expect(login.submitCode).toHaveBeenCalledOnce();
    expect(submitted).toEqual(['haz X', 'una instrucción de verdad', 'y otra']);
  });

  it('escapes the Markdown characters of the link so Telegram does not turn its underscores into italics', async () => {
    const real = 'https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key&code_challenge=EWdX_yRL&code_challenge_method=S256&state=ab_cd*e';
    const { router, login, replies, msg, end } = setup();
    login.start.mockResolvedValue({ ok: true, url: real, sessionId: 'sid-1' });
    await router(msg('haz X'));
    await end(EXPIRED);
    const text = replies.find((r) => r.includes('authorize')) ?? '';
    const urlPart = text.slice(text.indexOf('https://'), text.indexOf('\n', text.indexOf('https://')));
    expect(urlPart).not.toMatch(/(?<!\\)[_*`[]/);
    expect(urlPart.replace(/\\([_*`[])/g, '$1')).toBe(real);
  });
});

describe('createCommandRouter — a queued message gets its own answer (S-108 Z4-6)', () => {
  it('replies to the queued message when its run starts, not with the run in progress', async () => {
    const gateway = new RunGateway();
    gateway.bindSubmit(() => ({ queued: true, position: 1 }));
    const router = createCommandRouter({ translator, gateway, activeProject: mutableProject('p'), ports: fakePorts(), now: () => 0, heartbeatMs: 1e9 });
    const replies: string[] = [];
    await router(makeMsg('segunda', replies));

    // The run already in progress (started on the desktop) ends.
    gateway.publish({ type: 'end', project: 'p', code: 0 });
    await flush();
    expect(replies).toHaveLength(1);

    gateway.publish({ type: 'start', project: 'p', text: 'segunda' });
    gateway.publish({ type: 'end', project: 'p', code: 1, error: 'boom' });
    await flush();
    expect(replies.at(-1)).toContain('boom');
  });
});
