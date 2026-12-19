import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { RunId } from '../../../../shared/domain/agent';
import { answerFilePath, readUiAnswer, writeUiRequest } from '../../../shared/ui-rendezvous';
import { RunInteraction, type RunInteractionContext } from './run-interaction';

/**
 * `devia_routines` is served by the MAIN process (S-96): no card, no question timer.
 * The project and the run key are bound by the runner, so the interaction only forwards the input.
 */
describe('RunInteraction — devia_routines', () => {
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
      advertised: ['todo', 'routines'],
      timeoutMs: 1_000,
      handlers: { onUiToolRequest },
      routines: () => ({ text: '[]' }),
      ...over,
    });

  const request = (callId: string, toolInput: unknown): void =>
    writeUiRequest(uiDir, { callId, tool: 'routines', toolInput, expectsAnswer: true });
  const answerOf = (callId: string): string | undefined => readUiAnswer(answerFilePath(uiDir, callId))?.answer;
  const tick = async (ms = 100): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-routines-'));
    onUiToolRequest.mockClear();
  });

  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('answers with the port result, without drawing a card', async () => {
    const routines = vi.fn(() => ({ text: '[{"id":"r1"}]' }));
    interaction = build({ routines });
    interaction.attach(handle);
    interaction.start();
    request('c1', { op: 'list' });
    await tick();
    expect(routines).toHaveBeenCalledWith({ op: 'list' });
    expect(answerOf('c1')).toBe('[{"id":"r1"}]');
    expect(onUiToolRequest).not.toHaveBeenCalled();
  });

  it('serves the call once even though the request file is seen on many polls', async () => {
    const routines = vi.fn(() => ({ text: 'ok' }));
    interaction = build({ routines });
    interaction.attach(handle);
    interaction.start();
    request('c1', { op: 'list' });
    await tick(500);
    expect(routines).toHaveBeenCalledTimes(1);
  });

  it('a refusal of the port is delivered as the answer text', async () => {
    interaction = build({ routines: () => ({ text: 'A routine run cannot create or change routines.', isError: true }) });
    interaction.attach(handle);
    interaction.start();
    request('c1', { op: 'create' });
    await tick();
    expect(answerOf('c1')).toMatch(/cannot create or change/);
  });

  it('answers a usable message when the input is not an object, without calling the port', async () => {
    const routines = vi.fn(() => ({ text: 'x' }));
    interaction = build({ routines });
    interaction.attach(handle);
    interaction.start();
    request('c1', 'list');
    await tick();
    expect(routines).not.toHaveBeenCalled();
    expect(answerOf('c1')).toMatch(/unusable/i);
  });

  it('does not serve the tool when it is not advertised or the port is absent', async () => {
    const routines = vi.fn(() => ({ text: 'x' }));
    interaction = build({ routines, advertised: ['todo'] });
    interaction.attach(handle);
    interaction.start();
    request('c1', { op: 'list' });
    await tick();
    expect(routines).not.toHaveBeenCalled();
  });
});
