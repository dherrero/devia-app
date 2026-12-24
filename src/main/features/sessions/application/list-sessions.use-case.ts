import { mainText } from '../../../shared/i18n/main-text';
import type { ProjectRegistry, SessionStore } from '../../../shared/ports';
import type { SessionMeta } from '../../../../shared/domain/session';
import { summarizeSessionStats } from '../../../../shared/domain/session-stats';

/**
 * List every persisted session for a project as lightweight metadata. The
 * sidebar uses this to render the history dropdown — no need to ship the
 * full message arrays until the user clicks a session.
 */
export class ListSessionsUseCase {
  constructor(private readonly deps: {
    registry: ProjectRegistry;
    sessions: SessionStore;
  }) {}

  execute(projectPath: string): SessionMeta[] {
    const all = this.deps.sessions.list(projectPath);
    const activeId = this.deps.registry.find(projectPath)?.activeSessionId ?? null;
    return all.map((s) => ({
      id: s.id,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      messageCount: conversationalCount(s.messages),
      preview: previewOf(s.messages),
      isActive: s.id === activeId,
      ...(s.stats && { stats: summarizeSessionStats(s.stats) }),
      ...(s.agentId !== undefined && { agentId: s.agentId }),
      ...(s.routine !== undefined && { routine: { id: s.routine.id, name: s.routine.name } }),
    }));
  }
}

function previewOf(messages: unknown[]): string {
  if (!Array.isArray(messages)) return mainText('main.sessions.noMessages');
  const firstUser = messages.find((m): m is { role: string; text?: string } =>
    !!m && typeof m === 'object' && (m as { role?: unknown }).role === 'user',
  );
  const text = (firstUser?.text ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return mainText('main.sessions.noMessages');
  return text.length > 60 ? text.slice(0, 57) + '…' : text;
}

/** Messages the user can recognise as conversation: system markers ("session reset") do not count (T-676). */
function conversationalCount(messages: unknown[]): number {
  if (!Array.isArray(messages)) return 0;
  return messages.filter((m) => !!m && typeof m === 'object' && (m as { role?: unknown }).role !== 'system').length;
}
