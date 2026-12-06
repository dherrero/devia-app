import { describe, expect, it } from 'vitest';
import { isEmptyAssistantMessage } from './empty-assistant-message';
import type { ChatMessage } from '../../../../shared/domain/chat';

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm', role: 'assistant', text: '', ...over });

describe('isEmptyAssistantMessage (T-683)', () => {
  it('is true for a finished assistant message with nothing in it', () => {
    expect(isEmptyAssistantMessage(msg())).toBe(true);
    expect(isEmptyAssistantMessage(msg({ text: '  \n', toolCalls: [], contentBlocks: [] }))).toBe(true);
  });

  it.each<[string, Partial<ChatMessage>]>([
    ['still streaming', { streaming: true }],
    ['has text', { text: 'hola' }],
    ['has thinking', { thinking: 'hmm' }],
    ['has a tool call', { toolCalls: [{ id: 't', name: 'Read', input: {} } as never] }],
    ['has content blocks', { contentBlocks: [{ type: 'text', text: 'x' } as never] }],
    ['carries an error card', { userError: { code: 'x' } as never }],
    ['is a handoff divider', { kind: 'handoff' }],
  ])('is false when it %s', (_name, over) => {
    expect(isEmptyAssistantMessage(msg(over))).toBe(false);
  });

  it('is false for non-assistant roles', () => {
    expect(isEmptyAssistantMessage({ id: 's', role: 'system', text: '' })).toBe(false);
  });

  describe('a run stopped by question_timeout (S-75)', () => {
    const ask = { id: 'q', name: 'mcp__devia-ui__devia_ask_user', input: {} };
    const stopped = (over: Partial<ChatMessage> = {}): ChatMessage =>
      msg({ cancelReason: 'question_timeout', tools: [ask.name], toolCalls: [ask as never], contentBlocks: [{ kind: 'tool_ref', toolCallId: 'q' } as never], ...over });

    it('is empty when all it holds is the question nobody answered (the orphan card draws it)', () => {
      expect(isEmptyAssistantMessage(stopped())).toBe(true);
    });

    it('is not empty once the question has its answer: it shows as an answered record', () => {
      expect(isEmptyAssistantMessage(stopped({ toolCalls: [{ ...ask, result: 'Sushi' } as never] }))).toBe(false);
    });

    it('is not empty when the agent wrote something else too', () => {
      expect(isEmptyAssistantMessage(stopped({ text: 'Antes de preguntar...' }))).toBe(false);
      expect(isEmptyAssistantMessage(stopped({ toolCalls: [ask as never, { id: 'r', name: 'Read', input: {} } as never] }))).toBe(false);
      expect(isEmptyAssistantMessage(stopped({ tools: [ask.name, 'Read'] }))).toBe(false);
    });

    it('a question left unanswered by another cancellation stays visible', () => {
      expect(isEmptyAssistantMessage(stopped({ cancelReason: 'user' }))).toBe(false);
    });
  });
});
