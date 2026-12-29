import { describe, it, expect, vi, afterEach } from 'vitest';
import { RunGateway } from './run-gateway';
import { createRunCompletion } from './run-completion';
import { parseWorkerReport } from '../../shared/domain/cross-agent';
import type { RunId } from '../../shared/domain/agent';

const RUN_A = 'run-a' as RunId;
const RUN_B = 'run-b' as RunId;
const delta = (text: string): string => JSON.stringify({ type: 'text_delta', delta: text });

function trackedGateway(): { gateway: RunGateway; unsubscribed: () => number; subscribed: () => number } {
  const gateway = new RunGateway();
  const original = gateway.subscribe.bind(gateway);
  let subs = 0;
  let unsubs = 0;
  gateway.subscribe = (listener) => {
    subs += 1;
    const off = original(listener);
    return () => {
      unsubs += 1;
      off();
    };
  };
  return { gateway, unsubscribed: () => unsubs, subscribed: () => subs };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createRunCompletion', () => {
  it('resolves done with the concatenated assistant text only', async () => {
    const { gateway } = trackedGateway();
    const pending = createRunCompletion(gateway).await('w1');
    gateway.publish({ type: 'start', project: 'w1', runId: RUN_A, agentId: 'pi' });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_A, line: delta('Hel') });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_A, line: JSON.stringify({ type: 'tool_use', name: 'Read' }) });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_A, line: delta('lo') });
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_A, code: 0 });
    await expect(pending).resolves.toEqual({ status: 'done', finalText: 'Hel\nlo' });
  });

  it('resolves failed and carries the error when the run exits with an error', async () => {
    const { gateway } = trackedGateway();
    const pending = createRunCompletion(gateway).await('w1');
    gateway.publish({ type: 'start', project: 'w1', runId: RUN_A });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_A, line: delta('partial') });
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_A, code: 1, error: 'boom' });
    await expect(pending).resolves.toEqual({ status: 'failed', finalText: 'partial', error: 'boom' });
  });

  it('resolves cancelled when the run ended with a cancel reason', async () => {
    const { gateway } = trackedGateway();
    const pending = createRunCompletion(gateway).await('w1');
    gateway.publish({ type: 'start', project: 'w1', runId: RUN_A });
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_A, code: null, cancelReason: 'user' });
    const outcome = await pending;
    expect(outcome.status).toBe('cancelled');
  });

  it('resolves failed when the run ends without ever starting (busy / early exit)', async () => {
    const { gateway } = trackedGateway();
    const pending = createRunCompletion(gateway).await('w1');
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_A, code: 1, error: 'busy' });
    await expect(pending).resolves.toEqual({ status: 'failed', finalText: '', error: 'busy' });
  });

  it('times out, calls onTimeout and resolves timeout with the text so far', async () => {
    vi.useFakeTimers();
    const { gateway } = trackedGateway();
    const onTimeout = vi.fn();
    const pending = createRunCompletion(gateway).await('w1', { timeoutMs: 1000, onTimeout });
    gateway.publish({ type: 'start', project: 'w1', runId: RUN_A });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_A, line: delta('so far') });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toEqual({ status: 'timeout', finalText: 'so far' });
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('ignores events of another run on the same key and of another key', async () => {
    const { gateway } = trackedGateway();
    const pending = createRunCompletion(gateway).await('w1');
    gateway.publish({ type: 'start', project: 'w1', runId: RUN_A });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_B, line: delta('FOREIGN') });
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_B, code: 1, error: 'other run' });
    gateway.publish({ type: 'output', project: 'w2', runId: RUN_A, line: delta('OTHER KEY') });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_A, line: delta('mine') });
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_A, code: 0 });
    await expect(pending).resolves.toEqual({ status: 'done', finalText: 'mine' });
  });

  const run = async (events: object[]) => {
    const { gateway } = trackedGateway();
    const pending = createRunCompletion(gateway).await('w1');
    gateway.publish({ type: 'start', project: 'w1', runId: RUN_A });
    for (const event of events) gateway.publish({ type: 'output', project: 'w1', runId: RUN_A, line: JSON.stringify(event) });
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_A, code: 0 });
    return pending;
  };
  const text = (value: string) => ({ type: 'text_delta', delta: value });

  it('keeps the last error line of this run, even when the run ends with code 0', async () => {
    const outcome = await run([
      { type: 'error', message: 'first' },
      { type: 'error', message: 'context window exceeded' },
    ]);
    expect(outcome).toEqual({ status: 'done', finalText: '', agentError: 'context window exceeded' });
  });

  it('ignores the error line of another run id', async () => {
    const { gateway } = trackedGateway();
    const pending = createRunCompletion(gateway).await('w1');
    gateway.publish({ type: 'start', project: 'w1', runId: RUN_A });
    gateway.publish({ type: 'output', project: 'w1', runId: RUN_B, line: JSON.stringify({ type: 'error', message: 'foreign' }) });
    gateway.publish({ type: 'end', project: 'w1', runId: RUN_A, code: 0 });
    await expect(pending).resolves.toEqual({ status: 'done', finalText: '' });
  });

  it.each([
    ['turn_end', { type: 'turn_end', stopReason: 'end_turn' }],
    ['tool_use', { type: 'tool_use', id: 't1', name: 'Bash', input: {} }],
    ['tool_result', { type: 'tool_result', toolUseId: 't1', content: '', isError: false }],
    ['thinking_start', { type: 'thinking_start' }],
    ['thinking_delta', { type: 'thinking_delta', delta: 'hm' }],
  ])('starts a new line for the text after a %s, so a final STATUS is not glued', async (_name, boundary) => {
    const outcome = await run([text('Sigue en segundo plano.'), boundary, boundary, text('STATUS: DONE_'), text('WITH_CONCERNS\nx')]);
    expect(outcome.finalText).toBe('Sigue en segundo plano.\nSTATUS: DONE_WITH_CONCERNS\nx');
    expect(parseWorkerReport(outcome.finalText).status).toBe('DONE_WITH_CONCERNS');
  });

  it('does not split the deltas of one message, so a STATUS quoted in prose still does not count', async () => {
    const outcome = await run([text('The line "'), { type: 'usage', outputTokens: 1 }, text('STATUS: DONE" is missing')]);
    expect(outcome.finalText).toBe('The line "STATUS: DONE" is missing');
    expect(parseWorkerReport(outcome.finalText).status).toBe('BLOCKED');
  });

  it.each(['max_tokens', 'pause_turn'])('does not split a sentence cut by %s', async (stopReason) => {
    const outcome = await run([text('The line "'), { type: 'turn_end', stopReason }, text('STATUS: DONE" is missing')]);
    expect(outcome.finalText).toBe('The line "STATUS: DONE" is missing');
  });

  it('does not split the text on what a background sub-agent does meanwhile', async () => {
    const outcome = await run([
      text('The line "'),
      { type: 'tool_use', id: 'sub', name: 'Read', input: {}, parentToolUseId: 'p' },
      { type: 'tool_result', toolUseId: 'sub', content: '', isError: false },
      text('STATUS: DONE" is missing'),
    ]);
    expect(outcome.finalText).toBe('The line "STATUS: DONE" is missing');
  });

  it('releases its listener on done, failed, cancelled and timeout', async () => {
    vi.useFakeTimers();
    const { gateway, unsubscribed, subscribed } = trackedGateway();
    const completion = createRunCompletion(gateway);

    const done = completion.await('d');
    gateway.publish({ type: 'start', project: 'd', runId: RUN_A });
    gateway.publish({ type: 'end', project: 'd', runId: RUN_A, code: 0 });
    await done;

    const failed = completion.await('f');
    gateway.publish({ type: 'start', project: 'f', runId: RUN_A });
    gateway.publish({ type: 'end', project: 'f', runId: RUN_A, code: 1, error: 'x' });
    await failed;

    const cancelled = completion.await('c');
    gateway.publish({ type: 'start', project: 'c', runId: RUN_A });
    gateway.publish({ type: 'end', project: 'c', runId: RUN_A, code: null, cancelReason: 'idle' });
    await cancelled;

    const timedOut = completion.await('t', { timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(10);
    await timedOut;

    expect(subscribed()).toBe(4);
    expect(unsubscribed()).toBe(4);
  });
});
