import { testTranslator } from '../../../shared/i18n/testing';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { RunId } from '../../../../shared/domain/agent';
import { answerFilePath, readUiAnswer, writeUiRequest } from '../../../shared/ui-rendezvous';
import { RunInteraction, type RunInteractionContext } from './run-interaction';

/**
 * `devia_spawn_agent` is a blocking UI tool the MAIN process serves itself
 * (S-56): no card, no question timer, and the idle watchdog is kept at bay
 * while the worker runs.
 */
describe('RunInteraction — devia_spawn_agent', () => {
  let uiDir: string;
  let interaction: RunInteraction;
  const handle = { kill: vi.fn(), answer: vi.fn(() => false), keepAlive: vi.fn() };
  const onUiToolRequest = vi.fn();

  const build = (over: Partial<RunInteractionContext> = {}): RunInteraction =>
    new RunInteraction({
      translate: testTranslator().t,
      runId: 'run-1' as RunId,
      agentId: 'claude',
      projectName: 'proj-a',
      projectCheckout: '/ws/proj-a',
      cwd: '/ws/proj-a',
      uiDir,
      mode: 'apply',
      isRemote: false,
      advertised: ['todo', 'spawn_agent'],
      timeoutMs: 1_000,
      handlers: { onUiToolRequest },
      spawnWorker: async () => '[pi · implementer · T-1] DONE',
      workerHeartbeatMs: 1_000,
      ...over,
    });

  const request = (callId: string, toolInput: unknown): void =>
    writeUiRequest(uiDir, { callId, tool: 'spawn_agent', toolInput, expectsAnswer: true });
  const answerOf = (callId: string): string | undefined => readUiAnswer(answerFilePath(uiDir, callId))?.answer;
  const tick = async (ms = 100): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-spawn-'));
    handle.kill.mockClear();
    handle.keepAlive.mockClear();
    onUiToolRequest.mockClear();
  });

  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('runs the worker and writes its report as the tool answer, without drawing a card', async () => {
    const spawnWorker = vi.fn(async () => '[pi · implementer · T-1] DONE');
    interaction = build({ spawnWorker });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'implementer', taskId: 'T-1' });
    await tick();

    expect(spawnWorker).toHaveBeenCalledWith({ role: 'implementer', taskId: 'T-1' });
    expect(answerOf('c1')).toBe('[pi · implementer · T-1] DONE');
    expect(onUiToolRequest).not.toHaveBeenCalled();
  });

  it('calls the worker once even though the request file is seen on many polls', async () => {
    const spawnWorker = vi.fn(() => new Promise<string>(() => undefined));
    interaction = build({ spawnWorker });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'reviewer', taskId: 'T-2' });
    await tick(500);
    expect(spawnWorker).toHaveBeenCalledTimes(1);
  });

  it('never arms the question timer: a long worker does not kill the controller', async () => {
    interaction = build({ spawnWorker: () => new Promise<string>(() => undefined), timeoutMs: 500 });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'implementer', taskId: 'T-1' });
    await tick(10_000);
    expect(handle.kill).not.toHaveBeenCalled();
  });

  it('keeps the idle watchdog at bay while the worker runs, and stops when it ends', async () => {
    let finish: (text: string) => void = () => undefined;
    interaction = build({ spawnWorker: () => new Promise<string>((resolve) => { finish = resolve; }) });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'implementer', taskId: 'T-1' });
    await tick(3_500);
    expect(handle.keepAlive.mock.calls.length).toBeGreaterThanOrEqual(3);

    finish('DONE');
    await tick(100);
    const after = handle.keepAlive.mock.calls.length;
    await tick(5_000);
    expect(handle.keepAlive.mock.calls.length).toBe(after);
  });

  it('answers an unusable request with how to fix it, without starting a worker', async () => {
    const spawnWorker = vi.fn(async () => 'x');
    interaction = build({ spawnWorker });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'architect', taskId: '' });
    await tick();

    expect(spawnWorker).not.toHaveBeenCalled();
    expect(answerOf('c1')).toMatch(/implementer|reviewer/);
  });

  it('turns a worker that throws into a readable answer instead of a hung call', async () => {
    interaction = build({ spawnWorker: async () => { throw new Error('boom'); } });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'implementer', taskId: 'T-1' });
    await tick();
    expect(answerOf('c1')).toContain('boom');
  });

  it('writes no answer once the run has ended (the rendezvous dir is gone)', async () => {
    let finish: (text: string) => void = () => undefined;
    interaction = build({ spawnWorker: () => new Promise<string>((resolve) => { finish = resolve; }) });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'implementer', taskId: 'T-1' });
    await tick();
    interaction.stop();
    fs.rmSync(uiDir, { recursive: true, force: true });
    finish('late');
    await tick();
    expect(fs.existsSync(uiDir)).toBe(false);
  });

  it('is not served when the run was not given the tool or no worker runner', async () => {
    const spawnWorker = vi.fn(async () => 'x');
    interaction = build({ spawnWorker, advertised: ['todo'] });
    interaction.attach(handle);
    interaction.start();
    request('c1', { role: 'implementer', taskId: 'T-1' });
    await tick();
    expect(spawnWorker).not.toHaveBeenCalled();
  });
});

describe('RunInteraction — devia_assign_agents', () => {
  let uiDir: string;
  let interaction: RunInteraction;
  const handle = { kill: vi.fn(), answer: vi.fn(() => false), keepAlive: vi.fn() };
  const onUiToolRequest = vi.fn();
  const question = {
    roles: ['implementer', 'reviewer'] as Array<'implementer' | 'reviewer'>,
    options: [
      { key: 'a', agentId: 'main' },
      { key: 'b', agentId: 'pi' },
    ],
  };

  const build = (assignAgents: RunInteractionContext['assignAgents'], over: Partial<RunInteractionContext> = {}): RunInteraction =>
    new RunInteraction({
      translate: testTranslator().t,
      runId: 'run-1' as RunId,
      agentId: 'claude',
      projectName: 'proj-a',
      projectCheckout: '/ws/proj-a',
      cwd: '/ws/proj-a',
      uiDir,
      mode: 'plan',
      isRemote: false,
      advertised: ['todo', 'assign_agents'],
      timeoutMs: 1_000,
      handlers: { onUiToolRequest },
      ...(assignAgents && { assignAgents }),
      ...over,
    });
  const request = (callId: string, toolInput: unknown = {}): void =>
    writeUiRequest(uiDir, { callId, tool: 'assign_agents', toolInput, expectsAnswer: true });
  const answerOf = (callId: string): string | undefined => readUiAnswer(answerFilePath(uiDir, callId))?.answer;
  const tick = async (ms = 100): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-assign-'));
    onUiToolRequest.mockClear();
  });
  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('answers straight away, with no card, when the project already has the answer', async () => {
    const assign = {
      prepare: vi.fn(async () => ({ kind: 'cached' as const, text: 'Saved for this project: implementer → pi.' })),
      finish: vi.fn(),
    };
    interaction = build(assign);
    interaction.attach(handle);
    interaction.start();
    request('c1', { roles: ['implementer'] });
    await tick();

    expect(assign.prepare).toHaveBeenCalledWith({ roles: ['implementer'], reassign: false });
    expect(answerOf('c1')).toContain('Saved for this project');
    expect(onUiToolRequest).not.toHaveBeenCalled();
  });

  it('draws a card with the question when something is still unanswered, and waits for the user', async () => {
    const assign = {
      prepare: vi.fn(async () => ({ kind: 'ask' as const, question, mainAgentId: 'claude' })),
      finish: vi.fn(async () => 'The user chose: implementer → pi (saved for this project).'),
    };
    interaction = build(assign);
    interaction.attach(handle);
    interaction.start();
    request('c1');
    await tick();

    expect(onUiToolRequest).toHaveBeenCalledTimes(1);
    const [callId, tool, payload, , blocking] = onUiToolRequest.mock.calls[0] as unknown[];
    expect(callId).toBe('c1');
    expect(tool).toBe('assign_agents');
    expect(payload).toMatchObject({ roles: ['implementer', 'reviewer'], mainAgentId: 'claude' });
    expect(blocking).toBe(true);
    expect(answerOf('c1')).toBeUndefined();
  });

  it('turns the card answer into the saved result the agent reads', async () => {
    const assign = {
      prepare: vi.fn(async () => ({ kind: 'ask' as const, question, mainAgentId: 'claude' })),
      finish: vi.fn(async () => 'The user chose: implementer → pi (saved for this project).'),
    };
    interaction = build(assign);
    interaction.attach(handle);
    interaction.start();
    request('c1');
    await tick();

    interaction.answer('c1', '1. b\n2. a');
    await tick();
    expect(assign.finish).toHaveBeenCalledWith(question, '1. b\n2. a');
    expect(answerOf('c1')).toContain('saved for this project');
  });

  it('calls prepare once even though the request is seen on many polls', async () => {
    const assign = { prepare: vi.fn(async () => ({ kind: 'ask' as const, question, mainAgentId: 'claude' })), finish: vi.fn() };
    interaction = build(assign);
    interaction.attach(handle);
    interaction.start();
    request('c1');
    await tick(500);
    expect(assign.prepare).toHaveBeenCalledTimes(1);
  });

  it('is not served without the capability, or when the run was not given the tool', async () => {
    const assign = { prepare: vi.fn(), finish: vi.fn() };
    interaction = build(assign, { advertised: ['todo'] });
    interaction.attach(handle);
    interaction.start();
    request('c1');
    await tick();
    expect(assign.prepare).not.toHaveBeenCalled();
  });

  it('answers with an explanation when preparing fails, instead of hanging', async () => {
    const assign = { prepare: vi.fn(async () => { throw new Error('detector down'); }), finish: vi.fn() };
    interaction = build(assign);
    interaction.attach(handle);
    interaction.start();
    request('c1');
    await tick();
    expect(answerOf('c1')).toContain('detector down');
  });

  describe('on a remote (Telegram) run', () => {
    const onRemoteAsk = vi.fn();
    const remote = (assign: NonNullable<RunInteractionContext['assignAgents']>, over: Partial<RunInteractionContext> = {}): RunInteraction =>
      build(assign, { isRemote: true, handlers: { onRemoteAsk, onUiToolRequest }, timeoutMs: 1_000, ...over });

    beforeEach(() => onRemoteAsk.mockClear());

    it('asks through the remote channel AND draws the desktop card (S-77), and waits for the reply', async () => {
      const assign = {
        prepare: vi.fn(async () => ({ kind: 'ask' as const, question, mainAgentId: 'claude' })),
        finish: vi.fn(async () => 'The user chose: implementer → pi (saved for this project).'),
      };
      interaction = remote(assign);
      interaction.attach(handle);
      interaction.start();
      request('c1');
      await tick();

      expect(onRemoteAsk).toHaveBeenCalledWith(
        'c1',
        'assign_agents',
        expect.objectContaining({ tool: 'assign_agents' }),
        'run-1',
        { question, mainAgentId: 'claude' },
      );
      expect(onUiToolRequest).toHaveBeenCalledWith('c1', 'assign_agents', expect.anything(), 'run-1', true);

      interaction.answer('c1', '1. b\n2. a');
      await tick();
      expect(assign.finish).toHaveBeenCalledWith(question, '1. b\n2. a');
      expect(answerOf('c1')).toContain('saved for this project');
    });

    it('S-102: stops the run when the question is left unanswered, as any other card', async () => {
      const assign = { prepare: vi.fn(async () => ({ kind: 'ask' as const, question, mainAgentId: 'claude' })), finish: vi.fn() };
      interaction = remote(assign);
      interaction.attach(handle);
      interaction.start();
      request('c1');
      await tick(301_000);
      expect(handle.kill).toHaveBeenCalledWith('question_timeout');
    });

    it('still saves a late reply that arrives after the agent moved on', async () => {
      const assign = {
        prepare: vi.fn(async () => ({ kind: 'ask' as const, question, mainAgentId: 'claude' })),
        finish: vi.fn(async () => 'saved'),
      };
      interaction = remote(assign);
      interaction.attach(handle);
      interaction.start();
      request('c1');
      await tick(60_000);
      interaction.answer('c1', '1. b\n2. a');
      await tick();
      expect(assign.finish).toHaveBeenCalledTimes(1);
    });

    it('answers a cached result directly, with nothing sent to the chat', async () => {
      const assign = { prepare: vi.fn(async () => ({ kind: 'cached' as const, text: 'Saved for this project: implementer → pi.' })), finish: vi.fn() };
      interaction = remote(assign);
      interaction.attach(handle);
      interaction.start();
      request('c1');
      await tick();
      expect(onRemoteAsk).not.toHaveBeenCalled();
      expect(answerOf('c1')).toContain('Saved for this project');
    });

    it('tells the agent to carry on when the relay has no way to ask', async () => {
      const assign = { prepare: vi.fn(async () => ({ kind: 'ask' as const, question, mainAgentId: 'claude' })), finish: vi.fn() };
      interaction = remote(assign, { handlers: { onUiToolRequest } });
      interaction.attach(handle);
      interaction.start();
      request('c1');
      await tick();
      expect(answerOf('c1')).toMatch(/cannot be asked/i);
    });
  });
});

/**
 * S-76: on a remote (Telegram) run, `devia_ask_user` and `devia_confirm` reach
 * the chat as buttons through `onRemoteAsk` instead of a desktop card.
 */
describe('RunInteraction — remote ask_user and confirm (S-76)', () => {
  let uiDir: string;
  let interaction: RunInteraction;
  const handle = { kill: vi.fn(), answer: vi.fn(() => false), keepAlive: vi.fn() };
  const onRemoteAsk = vi.fn();
  const onQuestionAsk = vi.fn();
  const onUiToolRequest = vi.fn();
  const grantConfirmation = vi.fn();

  const build = (over: Partial<RunInteractionContext> = {}): RunInteraction =>
    new RunInteraction({
      translate: testTranslator().t,
      runId: 'run-1' as RunId,
      agentId: 'claude',
      projectName: 'proj-a',
      projectCheckout: '/ws/proj-a',
      cwd: '/ws/proj-a',
      uiDir,
      mode: 'apply',
      isRemote: true,
      advertised: ['ask_user', 'confirm'],
      timeoutMs: 1_000,
      handlers: { onRemoteAsk, onQuestionAsk, onUiToolRequest },
      grantConfirmation,
      ...over,
    });
  const request = (callId: string, tool: 'ask_user' | 'confirm', toolInput: unknown): void =>
    writeUiRequest(uiDir, { callId, tool, toolInput, expectsAnswer: true });
  const answerOf = (callId: string): string | undefined => readUiAnswer(answerFilePath(uiDir, callId))?.answer;
  const tick = async (ms = 100): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-remote-ask-'));
    for (const fn of [handle.kill, handle.keepAlive, onRemoteAsk, onQuestionAsk, onUiToolRequest, grantConfirmation]) fn.mockClear();
  });

  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('publishes ask_user as a card on the remote channel and ALSO draws it on the desktop (S-77)', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', { questions: [{ question: '¿Cuál?', options: [{ label: 'A' }, { label: 'B' }] }] });
    await tick();

    expect(onRemoteAsk).toHaveBeenCalledTimes(1);
    const [callId, tool, card, runId] = onRemoteAsk.mock.calls[0] as [string, string, { steps: Array<{ options: unknown[] }> }, string];
    expect([callId, tool, runId]).toEqual(['q1', 'ask_user', 'run-1']);
    expect(card.steps[0]?.options).toHaveLength(2);
    expect(onQuestionAsk).toHaveBeenCalledTimes(1);
    expect(handle.answer).not.toHaveBeenCalled();
  });

  it('writes the button answer as the tool answer', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', { question: '¿Cuál?', options: [{ label: 'A' }] });
    await tick();
    interaction.answer('q1', 'A');
    expect(answerOf('q1')).toBe('A');
  });

  it('S-102: stops the run while the card waits in the chat', async () => {
    interaction = build({ timeoutMs: 500 });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', { question: '¿Cuál?', options: [{ label: 'A' }] });
    await tick(60_000);
    expect(handle.kill).toHaveBeenCalledWith('question_timeout');
  });

  it('publishes the card once even though the request file is seen on many polls', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', { question: '¿Cuál?', options: [{ label: 'A' }] });
    await tick(1_000);
    expect(onRemoteAsk).toHaveBeenCalledTimes(1);
  });

  it('without a relay that can ask, tells the agent to ask in plain text instead of hanging', async () => {
    interaction = build({ handlers: { onQuestionAsk, onUiToolRequest } });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', { question: '¿Cuál?' });
    await tick();
    expect(answerOf('q1')).toMatch(/not available/i);
  });

  it('publishes confirm as buttons and grants "always" only from the explicit answer', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('c1', 'confirm', { action: 'rm -rf dist' });
    await tick();
    expect(onRemoteAsk).toHaveBeenCalledWith('c1', 'confirm', expect.objectContaining({ tool: 'confirm' }), 'run-1', undefined);
    expect(onUiToolRequest).toHaveBeenCalledWith('c1', 'confirm', expect.anything(), 'run-1', true);

    const card = onRemoteAsk.mock.calls[0]?.[2] as { steps: Array<{ options: Array<{ label: string; answer: string }> }> };
    const yes = card.steps[0]?.options.find((o) => o.label === '✅ Sí');
    interaction.answer('c1', yes?.answer ?? '');
    expect(grantConfirmation).not.toHaveBeenCalled();

    request('c2', 'confirm', { action: 'git push' });
    await tick();
    const card2 = onRemoteAsk.mock.calls[1]?.[2] as typeof card;
    const always = card2.steps[0]?.options.find((o) => o.label === '✅ Sí, siempre');
    interaction.answer('c2', always?.answer ?? '');
    expect(grantConfirmation).toHaveBeenCalledWith('/ws/proj-a', 'git push', 'claude');
  });

  it('publishes a plan as a card with approve / yolo / keep planning (S-83) and still draws it on the desktop', async () => {
    interaction = build({ mode: 'plan', advertised: ['ask_user', 'plan_approve'] });
    interaction.attach(handle);
    interaction.start();
    writeUiRequest(uiDir, { callId: 'p1', tool: 'plan_approve', toolInput: { title: 'Mi plan', plan: 'Hacer X' }, expectsAnswer: true });
    await tick();

    expect(onRemoteAsk).toHaveBeenCalledWith('p1', 'plan_approve', expect.objectContaining({ tool: 'plan_approve' }), 'run-1', undefined);
    const card = onRemoteAsk.mock.calls[0]?.[2] as { steps: Array<{ question: string; options: unknown[] }> };
    expect(card.steps[0]?.question).toContain('Hacer X');
    expect(card.steps[0]?.options).toHaveLength(3);
    expect(onUiToolRequest).toHaveBeenCalledWith('p1', 'plan_approve', expect.anything(), 'run-1', true);

    interaction.answer('p1', 'respuesta');
    expect(answerOf('p1')).toBe('respuesta');
  });

  it('keeps the desktop card path when the run is not remote', async () => {
    interaction = build({ isRemote: false });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', { question: '¿Cuál?', options: [{ label: 'A' }] });
    await tick();
    expect(onRemoteAsk).not.toHaveBeenCalled();
    expect(onQuestionAsk).toHaveBeenCalledTimes(1);
  });
});

/**
 * S-77: a DESKTOP run whose relay is connected draws its cards on the desktop AND
 * in the chat; the first answer wins and the other surface is told.
 */
describe('RunInteraction — cards on both surfaces (S-77)', () => {
  let uiDir: string;
  let interaction: RunInteraction;
  const handle = { kill: vi.fn(), answer: vi.fn(() => false), keepAlive: vi.fn() };
  const onRemoteAsk = vi.fn();
  const onQuestionAsk = vi.fn();
  const onUiToolRequest = vi.fn();
  const onCardAnswered = vi.fn();
  const grantConfirmation = vi.fn();

  const build = (over: Partial<RunInteractionContext> = {}): RunInteraction =>
    new RunInteraction({
      translate: testTranslator().t,
      runId: 'run-1' as RunId,
      agentId: 'claude',
      projectName: 'proj-a',
      projectCheckout: '/ws/proj-a',
      cwd: '/ws/proj-a',
      uiDir,
      mode: 'apply',
      isRemote: false,
      fanOut: true,
      advertised: ['ask_user', 'confirm'],
      timeoutMs: 1_000,
      handlers: { onRemoteAsk, onQuestionAsk, onUiToolRequest, onCardAnswered },
      grantConfirmation,
      ...over,
    });
  const request = (callId: string, tool: 'ask_user' | 'confirm', toolInput: unknown): void =>
    writeUiRequest(uiDir, { callId, tool, toolInput, expectsAnswer: true });
  const answerOf = (callId: string): string | undefined => readUiAnswer(answerFilePath(uiDir, callId))?.answer;
  const tick = async (ms = 100): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  const ASK = { questions: [{ question: '¿Cuál?', options: [{ label: 'A' }, { label: 'B' }] }] };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-fanout-'));
    for (const fn of [handle.kill, handle.answer, onRemoteAsk, onQuestionAsk, onUiToolRequest, onCardAnswered, grantConfirmation]) fn.mockClear();
  });

  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('draws ask_user on the desktop AND publishes it to the chat', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick();
    expect(onQuestionAsk).toHaveBeenCalledTimes(1);
    expect(onRemoteAsk).toHaveBeenCalledWith('q1', 'ask_user', expect.objectContaining({ tool: 'ask_user' }), 'run-1', undefined);
  });

  it('draws confirm on both surfaces too', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('c1', 'confirm', { action: 'rm -rf dist' });
    await tick();
    expect(onUiToolRequest).toHaveBeenCalledTimes(1);
    expect(onRemoteAsk).toHaveBeenCalledWith('c1', 'confirm', expect.objectContaining({ tool: 'confirm' }), 'run-1', undefined);
  });

  it('the first answer wins: the desktop answers, a late chat answer writes nothing and reaches no stdin', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick();
    interaction.answer('q1', 'A', 'desktop');
    interaction.answer('q1', 'B', 'remote');
    expect(answerOf('q1')).toBe('A');
    expect(handle.answer).not.toHaveBeenCalled();
    expect(onCardAnswered).toHaveBeenCalledTimes(1);
    expect(onCardAnswered).toHaveBeenCalledWith('q1', 'run-1', 'desktop', 'A');
  });

  it('the first answer wins: the chat answers, and the desktop copy is told to close', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick();
    interaction.answer('q1', 'B', 'remote');
    interaction.answer('q1', 'A', 'desktop');
    expect(answerOf('q1')).toBe('B');
    expect(onCardAnswered).toHaveBeenCalledTimes(1);
    expect(onCardAnswered).toHaveBeenCalledWith('q1', 'run-1', 'remote', 'B');
  });

  it('a confirm "always" granted from the chat is persisted once', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('c1', 'confirm', { action: 'git push' });
    await tick();
    const card = onRemoteAsk.mock.calls[0]?.[2] as { steps: Array<{ options: Array<{ label: string; answer: string }> }> };
    const always = card.steps[0]?.options.find((o) => o.label === '✅ Sí, siempre');
    interaction.answer('c1', always?.answer ?? '', 'remote');
    interaction.answer('c1', always?.answer ?? '', 'desktop');
    expect(grantConfirmation).toHaveBeenCalledTimes(1);
  });

  it('S-102: stops the run for a card that also waits in the chat', async () => {
    interaction = build({ timeoutMs: 500 });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    request('c1', 'confirm', { action: 'x' });
    await tick(60_000);
    expect(handle.kill).toHaveBeenCalledWith('question_timeout');
  });

  it('without a relay (no fanOut) nothing is published and the timer stays', async () => {
    interaction = build({ fanOut: false, timeoutMs: 500 });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick(2_000);
    expect(onRemoteAsk).not.toHaveBeenCalled();
    expect(onQuestionAsk).toHaveBeenCalledTimes(1);
    expect(handle.kill).toHaveBeenCalledWith('question_timeout');
  });

  it('a card shown only on the desktop keeps accepting answers from any source exactly as before', async () => {
    interaction = build({ fanOut: false });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick();
    interaction.answer('q1', 'A');
    expect(answerOf('q1')).toBe('A');
    expect(onCardAnswered).not.toHaveBeenCalled();
  });

  it('publishes the card once even though the request file is seen on many polls', async () => {
    interaction = build();
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick(1_000);
    expect(onRemoteAsk).toHaveBeenCalledTimes(1);
  });

  it('S-77: a run started from Telegram answers first from the chat, and the desktop copy is told to close with the answer', async () => {
    interaction = build({ isRemote: true, fanOut: false });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick();
    expect(onQuestionAsk).toHaveBeenCalledTimes(1);
    expect(onRemoteAsk).toHaveBeenCalledTimes(1);
    interaction.answer('q1', 'Baloncesto', 'remote');
    interaction.answer('q1', 'Tenis', 'desktop');
    expect(answerOf('q1')).toBe('Baloncesto');
    expect(onCardAnswered).toHaveBeenCalledTimes(1);
    expect(onCardAnswered).toHaveBeenCalledWith('q1', 'run-1', 'remote', 'Baloncesto');
  });

  it('S-77: a run started from Telegram can be answered on the desktop and the chat copy closes', async () => {
    interaction = build({ isRemote: true, fanOut: false });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick();
    interaction.answer('q1', 'Tenis', 'desktop');
    interaction.answer('q1', 'Fútbol', 'remote');
    expect(answerOf('q1')).toBe('Tenis');
    expect(onCardAnswered).toHaveBeenCalledWith('q1', 'run-1', 'desktop', 'Tenis');
  });

  it('S-102: a Telegram-started run is stopped in time too', async () => {
    interaction = build({ isRemote: true, fanOut: false, timeoutMs: 500 });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    request('c1', 'confirm', { action: 'x' });
    await tick(60_000);
    expect(handle.kill).toHaveBeenCalledWith('question_timeout');
  });

  it('S-77: a Telegram-started run with no relay that can ask is told to ask in plain text', async () => {
    interaction = build({ isRemote: true, fanOut: false, handlers: { onQuestionAsk, onUiToolRequest } });
    interaction.attach(handle);
    interaction.start();
    request('q1', 'ask_user', ASK);
    await tick();
    expect(answerOf('q1')).toMatch(/not available/i);
    expect(onQuestionAsk).not.toHaveBeenCalled();
  });
});

