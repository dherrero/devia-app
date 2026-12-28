import * as path from 'node:path';
import { isPathContained } from '../../../shared/workspace-paths';
import type { WorkerContextBlocks } from '../../../../shared/domain/worker-context';
import type { SkillRef, SubagentRef } from '../../agents/domain';

export function skillsFor(skills: SkillRef[], scope: WorkerContextBlocks['skills'], cwd: string): SkillRef[] {
  if (scope === 'all') return skills;
  if (scope === 'none') return [];
  const root = path.resolve(cwd);
  return skills.filter((skill) => isPathContained(path.resolve(skill.dir), root));
}

export function subagentsFor(subagents: SubagentRef[], enabled: boolean): SubagentRef[] {
  return enabled ? subagents : [];
}

export function userServersFor<T extends { id: string }>(servers: T[], allowed: WorkerContextBlocks['mcpServers']): T[] {
  return allowed === 'all' ? servers : servers.filter((server) => allowed.includes(server.id));
}

/** Undefined means every kanban tool. */
export function kanbanToolsFor(level: WorkerContextBlocks['kanban']): readonly string[] | undefined {
  if (level === 'all') return undefined;
  return level === 'read' ? ['kanban_get_task'] : ['kanban_get_task', 'kanban_comment'];
}
