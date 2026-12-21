import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { RunId } from '../../../../shared/domain/agent';
import { answerFilePath, readUiAnswer, writeUiRequest } from '../../../shared/ui-rendezvous';
import { RunInteraction, type RunInteractionContext } from './run-interaction';

/**
 * `devia_wait` (S-59) is a blocking UI tool the MAIN process serves itself: no
 * question timer (a long wait must not be killed after 5 minutes), and the idle
 * watchdog is kept at bay for as long as the wait lasts.
 */
describe('RunInteraction — devia_wait', () => {
  let uiDir: string;
  let interaction: RunInteraction;
  const handle = { kill: vi.fn(), answer: vi.fn(() => false), keepAlive: vi.fn() };
  const onUiToolRequest = vi.fn();
  const auditAppend = vi.fn();

  const build = (over: Partial<RunInteractionContext> = {}): RunInteraction =>
    new RunInteraction({
      runId: 'run-1' as RunId,
      agentId: 'claude',
      projectName: 'proj-a',
      projectCheckout: '/ws/proj-a',
      cwd: '/ws/proj-a',
      uiDir,
      mode: 'apply',
      isRemote: false,
      advertised: ['todo', 'wait'],
      timeoutMs: 300_000,
      handlers: { onUiToolRequest },
      auditLog: { append: auditAppend } as never,
      ...over,
    });

  const started = (over: Partial<RunInteractionContext> = {}): RunInteraction => {
    interaction = build(over);
    interaction.attach(handle);
    interaction.start();
    return interaction;
  };

  const request = (callId: string, toolInput: unknown): void =>
    writeUiRequest(uiDir, { callId, tool: 'wait', toolInput, expectsAnswer: true });
  const answerOf = (callId: string): string | undefined => readUiAnswer(answerFilePath(uiDir, callId))?.answer;
  const tick = async (ms = 100): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-wait-'));
    for (const fn of [handle.kill, handle.keepAlive, handle.answer, onUiToolRequest, auditAppend]) fn.mockClear();
  });

  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('answers `elapsed` only after the requested time, and the question timer never kills the run', async () => {
    started();
    request('w1', { seconds: 600 });
    await tick(301_000);
    expect(handle.kill).not.toHaveBeenCalled();
    expect(answerOf('w1')).toBeUndefined();
    await tick(300_000);
    expect(answerOf('w1')).toMatch(/elapsed/);
    expect(answerOf('w1')).toContain('600');
    expect(handle.kill).not.toHaveBeenCalled();
  });

  it('keeps the idle watchdog at bay every 30 s while waiting and stops afterwards', async () => {
    started();
    request('w1', { seconds: 100 });
    await tick(95_000);
    // First nudge on start + one per 30 s.
    expect(handle.keepAlive.mock.calls.length).toBeGreaterThanOrEqual(3);
    await tick(10_000);
    expect(answerOf('w1')).toMatch(/elapsed/);
    const after = handle.keepAlive.mock.calls.length;
    await tick(120_000);
    expect(handle.keepAlive.mock.calls.length).toBe(after);
  });

  it('draws the countdown card on the desktop and not on a remote run', async () => {
    started();
    request('w1', { seconds: 60 });
    await tick();
    expect(onUiToolRequest).toHaveBeenCalledTimes(1);
    expect(onUiToolRequest).toHaveBeenCalledWith('w1', 'wait', { seconds: 60 }, 'run-1', true);
    interaction.stop();

    onUiToolRequest.mockClear();
    started({ isRemote: true });
    request('w2', { seconds: 60 });
    await tick();
    expect(onUiToolRequest).not.toHaveBeenCalled();
  });

  it('calls the handler once even though the request file is seen on many polls', async () => {
    started();
    request('w1', { seconds: 60 });
    await tick(1_000);
    expect(onUiToolRequest).toHaveBeenCalledTimes(1);
  });

  it('answer() cancels the wait with the seconds already waited', async () => {
    started();
    request('w1', { seconds: 600 });
    await tick(45_000);
    interaction.answer('w1', 'cancel');
    const text = answerOf('w1') ?? '';
    expect(text).toMatch(/cancelled/);
    expect(text).toContain('45');
    expect(handle.answer).not.toHaveBeenCalled();
    // Nothing is left running.
    const calls = handle.keepAlive.mock.calls.length;
    await tick(700_000);
    expect(handle.keepAlive.mock.calls.length).toBe(calls);
    expect(auditAppend.mock.calls.map((c) => c[0].summary)).toEqual(['request w1', 'answered:cancelled w1']);
  });

  it('a second answer, or one after the wait ended, writes nothing and never reaches the agent stdin', async () => {
    started();
    request('w1', { seconds: 10 });
    await tick(11_000);
    const first = answerOf('w1');
    expect(first).toMatch(/elapsed/);
    interaction.answer('w1', 'cancel');
    expect(answerOf('w1')).toBe(first);
    expect(handle.answer).not.toHaveBeenCalled();
  });

  it('two simultaneous waits: the keep-alive lasts until the last one ends', async () => {
    started();
    request('w1', { seconds: 60 });
    request('w2', { seconds: 150 });
    await tick(65_000);
    expect(answerOf('w1')).toMatch(/elapsed/);
    expect(answerOf('w2')).toBeUndefined();
    const mid = handle.keepAlive.mock.calls.length;
    await tick(60_000);
    expect(handle.keepAlive.mock.calls.length).toBeGreaterThan(mid);
    await tick(30_000);
    expect(answerOf('w2')).toMatch(/elapsed/);
    const end = handle.keepAlive.mock.calls.length;
    await tick(120_000);
    expect(handle.keepAlive.mock.calls.length).toBe(end);
  });

  it('shares the keep-alive with a running worker: it only stops when both are done', async () => {
    let finish: (text: string) => void = () => undefined;
    started({
      advertised: ['wait', 'spawn_agent'],
      spawnWorker: () => new Promise<string>((resolve) => { finish = resolve; }),
    });
    writeUiRequest(uiDir, { callId: 'sp', tool: 'spawn_agent', toolInput: { role: 'implementer', taskId: 'T-1' }, expectsAnswer: true });
    request('w1', { seconds: 40 });
    await tick(45_000);
    expect(answerOf('w1')).toMatch(/elapsed/);
    const calls = handle.keepAlive.mock.calls.length;
    await tick(60_000);
    // The worker still runs: the heartbeat must not have stopped with the wait.
    expect(handle.keepAlive.mock.calls.length).toBeGreaterThan(calls);
    finish('DONE');
    await tick(100);
    const end = handle.keepAlive.mock.calls.length;
    await tick(120_000);
    expect(handle.keepAlive.mock.calls.length).toBe(end);
  });

  it('stop() clears the timers and never writes into a finished run', async () => {
    started();
    request('w1', { seconds: 60 });
    await tick(1_000);
    interaction.stop();
    fs.rmSync(uiDir, { recursive: true, force: true });
    const calls = handle.keepAlive.mock.calls.length;
    await expect(tick(200_000)).resolves.toBeUndefined();
    expect(fs.existsSync(uiDir)).toBe(false);
    expect(handle.keepAlive.mock.calls.length).toBe(calls);
  });

  it('answers at once when the wait is 0 and starts no heartbeat', async () => {
    started();
    request('w1', { seconds: 0 });
    await tick();
    expect(answerOf('w1')).toMatch(/elapsed/);
    expect(answerOf('w1')).toContain('0');
    expect(handle.keepAlive).not.toHaveBeenCalled();
  });

  it('refuses an unusable request with a readable error and no timer', async () => {
    started();
    request('w1', { until: '18:00' });
    await tick();
    expect(answerOf('w1')).toMatch(/seconds|until/);
    expect(handle.keepAlive).not.toHaveBeenCalled();
    await tick(10_000);
    expect(handle.kill).not.toHaveBeenCalled();
  });

  it('is deadline-based: a clock jump (the computer slept) ends the wait at the next 30 s tick', async () => {
    started();
    request('w1', { seconds: 600 });
    await tick(1_000);
    vi.setSystemTime(Date.now() + 700_000);
    await tick(31_000);
    expect(answerOf('w1')).toMatch(/elapsed/);
  });
});
