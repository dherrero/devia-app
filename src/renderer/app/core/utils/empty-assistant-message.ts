import type { ChatMessage } from '../../../../shared/domain/chat';

/**
 * A finished assistant message with nothing to show: no text, thinking, tools,
 * blocks, error card or special kind. The run created it at start and the agent
 * never wrote into it (login failure, early exit), so the bubble would be just
 * an avatar with a useless copy button (T-683).
 */
export function isEmptyAssistantMessage(msg: ChatMessage): boolean {
  if (msg.role !== 'assistant' || msg.streaming) return false;
  if (msg.kind !== undefined || msg.worker !== undefined || msg.userError !== undefined) return false;
  if ((msg.text ?? '').trim() !== '') return false;
  if ((msg.thinking ?? '').trim() !== '') return false;
  return !(msg.toolCalls?.length || msg.tools?.length || msg.contentBlocks?.length);
}
