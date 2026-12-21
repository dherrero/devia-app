import { normalizeWaitInput } from '../../../../shared/domain/ui-tools';
import type { UiLocalResolution } from './ui-tools-call';

/**
 * `devia_wait` (S-59) validated INSIDE the MCP server, before the rendezvous:
 * `until` is turned into seconds with this process's clock, and unusable input
 * is refused here so the agent gets a readable error instead of waiting for
 * nothing. The main process normalises again (the request file is not trusted).
 */
export function makeWaitResolver(now: () => number = Date.now): (tool: string, args: unknown) => Promise<UiLocalResolution> {
  return async (tool, args) => {
    if (tool !== 'wait') return null;
    const input = normalizeWaitInput(args, now());
    if (input === null) {
      return {
        text:
          'Expected { seconds: number } or { until: ISO-8601 time WITH a zone, e.g. 2026-12-21T18:00:00+01:00 }. ' +
          'Fix the call, or continue without waiting.',
        isError: true,
      };
    }
    return { passThrough: input };
  };
}
