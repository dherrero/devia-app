/**
 * Accumulate the assistant's reply text from the run's event stream (E-DSK-14).
 *
 * The runner emits one serialised {@link AgentEvent} per line (cli-launcher
 * `onOutput`), the same shape for every adapter. The assistant's prose arrives
 * as a sequence of `text_delta` chunks, so we APPEND each delta to rebuild the
 * full reply. Everything else (status, thinking, tool_use/tool_result, usage,
 * turn_end, …) carries no displayable answer and is ignored.
 */
interface AgentEventLine {
  type?: string;
  delta?: string;
}

/**
 * Fold a stream line into the running assistant text. Returns the new value
 * (`prev` + delta for a `text_delta`, `prev` unchanged otherwise). Malformed or
 * non-JSON lines are ignored.
 */
export function foldAssistantText(line: string, prev: string): string {
  let event: AgentEventLine;
  try {
    event = JSON.parse(line) as AgentEventLine;
  } catch {
    return prev;
  }
  if (event.type === 'text_delta' && typeof event.delta === 'string') {
    return prev + event.delta;
  }
  return prev;
}

/** A message cut by these stop reasons goes on in the next one, possibly mid-sentence. */
const CONTINUED_STOPS: ReadonlySet<string> = new Set(['max_tokens', 'pause_turn']);

export interface RunReportFold {
  push(line: string): void;
  readonly text: string;
  /** Message of the last `error` line: a run can report one and still exit 0. */
  readonly agentError: string | undefined;
}

/**
 * Like {@link foldAssistantText}, for text that is PARSED: a line-anchored
 * `STATUS:` must not end up glued to the previous turn, so the text that follows
 * a tool call, thinking or the end of a turn starts on a new line. Deltas with
 * nothing between them are never split.
 */
export function createRunReportFold(): RunReportFold {
  let text = '';
  let agentError: string | undefined;
  let boundary = false;
  // A background sub-agent works while the main agent writes: its calls are not a break.
  const subagentCalls = new Set<string>();

  return {
    get text() {
      return text;
    },
    get agentError() {
      return agentError;
    },
    push(line) {
      let event: Record<string, unknown>;
      try {
        event = (JSON.parse(line) ?? {}) as Record<string, unknown>;
      } catch {
        return;
      }
      switch (event['type']) {
        case 'text_delta': {
          const delta = event['delta'];
          if (typeof delta !== 'string' || delta.length === 0) return;
          if (boundary && text.length > 0 && !text.endsWith('\n') && !delta.startsWith('\n')) text += '\n';
          boundary = false;
          text += delta;
          return;
        }
        case 'error':
          if (typeof event['message'] === 'string' && event['message'].length > 0) agentError = event['message'];
          return;
        case 'turn_end':
          if (!CONTINUED_STOPS.has(String(event['stopReason']))) boundary = true;
          return;
        case 'tool_use':
          if (event['parentToolUseId'] === undefined) boundary = true;
          else subagentCalls.add(String(event['id']));
          return;
        case 'tool_result':
          if (!subagentCalls.has(String(event['toolUseId']))) boundary = true;
          return;
        case 'thinking_start':
        case 'thinking_delta':
          boundary = true;
          return;
        default:
          return;
      }
    },
  };
}
