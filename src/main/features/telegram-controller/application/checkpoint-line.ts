import type { CheckpointBoundary } from '../../../../shared/domain/checkpoint';
import type { Translate } from '../../../../shared/domain/language';

/**
 * The one line the chat gets when Devia suggests a clean cut (S-70). Telegram
 * has no button to continue in a fresh session, so the line only says that the
 * state is saved and where to resume from.
 */
export function checkpointLine(event: {
  boundary: CheckpointBoundary;
  specId: string;
  taskId?: string;
  contextPercent: number | null;
}, t: Translate): string {
  if (event.boundary === 'spec_done') return t('telegram.checkpoint.spec_done', { spec: event.specId });
  const task = event.taskId ?? '';
  const line = event.contextPercent === null
    ? t('telegram.checkpoint.task_closed', { task })
    : t('telegram.checkpoint.task_closed_context', { task, percent: Math.round(event.contextPercent) });
  return task === '' ? line.replace(/ {2,}/g, ' ') : line;
}
