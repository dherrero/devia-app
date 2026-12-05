import type { CheckpointBoundary } from '../../../../shared/domain/checkpoint';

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
}): string {
  if (event.boundary === 'spec_done') {
    return `✅ Spec ${event.specId} terminado. Buen momento para una sesión nueva: el estado ya está guardado en el tablero y en la memoria.`;
  }
  const context = event.contextPercent === null ? '' : ` y el contexto va al ${Math.round(event.contextPercent)} %`;
  return `✂️ Tarea ${event.taskId ?? ''} cerrada${context}. Buen momento para una sesión nueva: el estado ya está guardado en el tablero y en la memoria.`.replace('Tarea  cerrada', 'Tarea cerrada');
}
