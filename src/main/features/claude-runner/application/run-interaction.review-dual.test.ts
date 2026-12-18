import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { RunId } from '../../../../shared/domain/agent';
import { answerFilePath, readUiAnswer, writeUiRequest } from '../../../shared/ui-rendezvous';
import { RunInteraction, type RunInteractionContext } from './run-interaction';

/**
 * `devia_review_dual` is a blocking UI tool the MAIN process serves itself
 * (S-69): no card, no question timer, and the idle watchdog is kept at bay
 * while the two reviewers run.
 */
describe('RunInteraction — devia_review_dual', () => {
  let uiDir: string;
  let interaction: RunInteraction;
  const handle = { kill: vi.fn(), answer: vi.fn(() => false), keepAlive: vi.fn() };
  const onUiToolRequest = vi.fn();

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
      advertised: ['todo', 'review_dual'],
      timeoutMs: 1_000,
      handlers: { onUiToolRequest },
      reviewDual: async () => 'DUAL REVIEW: approved',
      workerHeartbeatMs: 1_000,
      ...over,
    });

  const request = (callId: string, toolInput: unknown): void =>
    writeUiRequest(uiDir, { callId, tool: 'review_dual', toolInput, expectsAnswer: true });
  const answerOf = (callId: string): string | undefined => readUiAnswer(answerFilePath(uiDir, callId))?.answer;
  const tick = async (ms = 100): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-dual-'));
    handle.kill.mockClear();
    handle.keepAlive.mockClear();
    onUiToolRequest.mockClear();
  });

  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('runs the review and writes its text as the answer, without drawing a card', async () => {
    const reviewDual = vi.fn(async () => 'DUAL REVIEW: approved');
    interaction = build({ reviewDual });
    interaction.attach(handle);
    interaction.start();
    request('c1', { taskId: 'T-1' });
    await tick();
    expect(reviewDual).toHaveBeenCalledWith({ taskId: 'T-1' });
    expect(answerOf('c1')).toBe('DUAL REVIEW: approved');
    expect(onUiToolRequest).not.toHaveBeenCalled();
  });

  it('passes a valid baseSha and answers with a usable message when the arguments are bad', async () => {
    const reviewDual = vi.fn(async () => 'ok');
    interaction = build({ reviewDual });
    interaction.attach(handle);
    interaction.start();
    request('c1', { taskId: 'T-1', baseSha: 'abcdef0' });
    request('c2', { taskId: 'T-1', baseSha: '--output=x' });
    await tick();
    expect(reviewDual).toHaveBeenCalledTimes(1);
    expect(reviewDual).toHaveBeenCalledWith({ taskId: 'T-1', baseSha: 'abcdef0' });
    expect(answerOf('c2')).toMatch(/unusable/i);
  });

  it('calls the review once even though the request file is seen on many polls', async () => {
    const reviewDual = vi.fn(() => new Promise<string>(() => undefined));
    interaction = build({ reviewDual });
    interaction.attach(handle);
    interaction.start();
    request('c1', { taskId: 'T-2' });
    await tick(500);
    expect(reviewDual).toHaveBeenCalledTimes(1);
  });

  it('never arms the question timer and keeps the idle watchdog alive while it waits', async () => {
    interaction = build({ reviewDual: () => new Promise<string>(() => undefined), timeoutMs: 500 });
    interaction.attach(handle);
    interaction.start();
    request('c1', { taskId: 'T-1' });
    await tick(10_000);
    expect(handle.kill).not.toHaveBeenCalled();
    expect(handle.keepAlive).toHaveBeenCalled();
  });

  it('reports a failure as text, never as an approval', async () => {
    interaction = build({
      reviewDual: async () => {
        throw new Error('boom');
      },
    });
    interaction.attach(handle);
    interaction.start();
    request('c1', { taskId: 'T-1' });
    await tick();
    const answer = answerOf('c1') ?? '';
    expect(answer).toMatch(/could not run/i);
    expect(answer).toMatch(/NOT reviewed/);
    expect(answer).not.toContain('DUAL REVIEW: approved');
  });
});
