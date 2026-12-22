import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import type { RunId } from '../../../../shared/domain/agent';
import { writeUiRequest } from '../../../shared/ui-rendezvous';
import { RunInteraction, type RunInteractionContext } from './run-interaction';

/** S-102: a review request waits in the chat too, so the 5-minute question timer must not kill it. */
describe('RunInteraction — devia_request_review card', () => {
  let uiDir: string;
  let interaction: RunInteraction;
  const handle = { kill: vi.fn(), answer: vi.fn(() => false), keepAlive: vi.fn() };
  const onUiToolRequest = vi.fn();
  const onRemoteAsk = vi.fn();

  const askForReview = async (over: Partial<RunInteractionContext>): Promise<void> => {
    interaction = new RunInteraction({
      runId: 'run-1' as RunId,
      agentId: 'claude',
      projectName: 'proj-a',
      projectCheckout: '/ws/proj-a',
      cwd: '/ws/proj-a',
      uiDir,
      mode: 'apply',
      isRemote: false,
      advertised: ['request_review'],
      timeoutMs: 300_000,
      handlers: { onUiToolRequest, onRemoteAsk },
      auditLog: { append: vi.fn() } as never,
      ...over,
    });
    interaction.attach(handle);
    interaction.start();
    writeUiRequest(uiDir, { callId: 'r1', tool: 'request_review', toolInput: { intro: 'Mira' }, expectsAnswer: true });
    await vi.advanceTimersByTimeAsync(100);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    uiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-review-'));
    for (const fn of [handle.kill, onUiToolRequest, onRemoteAsk]) fn.mockClear();
  });

  afterEach(() => {
    interaction?.stop();
    vi.useRealTimers();
    fs.rmSync(uiDir, { recursive: true, force: true });
  });

  it('with a chat relay the review is published there and the run is not killed', async () => {
    await askForReview({ fanOut: true });
    expect(onRemoteAsk).toHaveBeenCalledOnce();
    expect(onRemoteAsk.mock.calls[0]?.[1]).toBe('request_review');
    await vi.advanceTimersByTimeAsync(301_000);
    expect(handle.kill).not.toHaveBeenCalled();
  });

  it('without a relay the question timer still applies', async () => {
    await askForReview({});
    expect(onRemoteAsk).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(301_000);
    expect(handle.kill).toHaveBeenCalledWith('question_timeout');
  });
});
