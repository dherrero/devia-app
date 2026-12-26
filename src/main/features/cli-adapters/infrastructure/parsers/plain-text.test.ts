import { describe, it, expect } from 'vitest';
import { createPlainTextParser } from './plain-text';
import { createGrokEventStreamParser } from './grok-event-stream';
import type { AgentEvent } from '../../domain/stream-parser';

function textOf(make: typeof createPlainTextParser, chunks: string[]): string {
  let text = '';
  const parser = make((e: AgentEvent) => { if (e.type === 'text_delta') text += e.delta; });
  for (const chunk of chunks) parser.feed(chunk);
  parser.flush();
  return text;
}

const REPLY = '# Title\n\n```py\ndef f():\n    return 1\n```\n';

describe.each([
  ['plain text', createPlainTextParser],
  ['grok non-JSON fallback', createGrokEventStreamParser],
])('%s', (_name, make) => {
  it('keeps indentation and blank lines, however the chunks are cut', () => {
    expect(textOf(make, [REPLY.slice(0, 14), REPLY.slice(14, 30), REPLY.slice(30)])).toBe(REPLY);
  });

  it('drops the carriage return of CRLF output', () => {
    expect(textOf(make, ['a\r\n\r\n  b\r\n'])).toBe('a\n\n  b\n');
  });
});
