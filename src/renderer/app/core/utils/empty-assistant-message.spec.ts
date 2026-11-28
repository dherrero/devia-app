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
});
