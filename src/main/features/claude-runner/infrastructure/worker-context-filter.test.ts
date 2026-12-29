import * as path from 'node:path';
import { describe, it, expect } from 'vitest';
import { kanbanToolsFor, skillsFor, subagentsFor, userServersFor } from './worker-context-filter';

const cwd = path.resolve('/wt/session');
const skill = (name: string, dir: string) => ({ name, description: '', dir: path.resolve(dir) });
const skills = [
  skill('mine', '/wt/session/.agents/skills/mine'),
  skill('sibling', '/wt/session-2/.agents/skills/sibling'),
  skill('global', '/home/u/.claude/skills/global'),
];
const servers = [{ id: 'a' }, { id: 'b' }];

describe('worker context filtering', () => {
  it('filters skills by scope', () => {
    expect(skillsFor(skills, 'all', cwd)).toEqual(skills);
    expect(skillsFor(skills, 'none', cwd)).toEqual([]);
    expect(skillsFor(skills, 'project', cwd).map((s) => s.name)).toEqual(['mine']);
  });

  it('keeps or drops every sub-agent', () => {
    const subagents = [{ name: 'h', description: '', file: 'h.md' }];
    expect(subagentsFor(subagents, true)).toEqual(subagents);
    expect(subagentsFor(subagents, false)).toEqual([]);
  });

  it('keeps only the listed servers', () => {
    expect(userServersFor(servers, 'all')).toEqual(servers);
    expect(userServersFor(servers, [])).toEqual([]);
    expect(userServersFor(servers, ['b', 'zzz'])).toEqual([{ id: 'b' }]);
  });

  it('maps the kanban level to a tool allowlist', () => {
    expect(kanbanToolsFor('read')).toEqual(['kanban_get_task']);
    expect(kanbanToolsFor('read-comment')).toEqual(['kanban_get_task', 'kanban_comment']);
    expect(kanbanToolsFor('all')).toBeUndefined();
  });
});
