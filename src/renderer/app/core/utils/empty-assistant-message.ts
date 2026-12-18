import type { ChatMessage } from '../../../../shared/domain/chat';
import { isAskUserTool } from '../../../../shared/domain/question-ask';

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
  if (holdsOnlyAnOrphanedQuestion(msg)) return true;
  return !(msg.toolCalls?.length || msg.tools?.length || msg.contentBlocks?.length);
}

/**
 * S-75: a run stopped by question_timeout whose only content is the question
 * nobody answered. The orphan card at the end of the feed draws that question
 * (and takes the answer), so the message itself would be a second, empty avatar.
 * Once the question has its answer it is a record again and the message shows.
 */
function holdsOnlyAnOrphanedQuestion(msg: ChatMessage): boolean {
  if (msg.cancelReason !== 'question_timeout') return false;
  const calls = msg.toolCalls ?? [];
  if (calls.length === 0 || !(msg.tools ?? []).every(isAskUserTool)) return false;
  return calls.every((c) => isAskUserTool(c.name) && c.result === undefined && c.isError !== true);
}
