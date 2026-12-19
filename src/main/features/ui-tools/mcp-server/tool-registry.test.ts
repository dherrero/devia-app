import { describe, expect, it } from 'vitest';

import { isServerHandledUiTool } from '../../../../shared/domain/ui-tools';
import { UI_TOOL_REGISTRY } from './tool-registry';

describe('ask_user tool description', () => {
  const description = UI_TOOL_REGISTRY.ask_user.description;

  it('tells the agent to ALWAYS use the card for every question', () => {
    expect(description).toContain('ALWAYS');
  });

  it('advertises a context field so approvals carry what is approved (S-64)', () => {
    const schema = JSON.stringify(UI_TOOL_REGISTRY.ask_user.inputSchema);
    expect(schema).toContain('"context"');
  });

  it('no longer sends open-ended questions to plain text', () => {
    expect(description).not.toContain('plain text in your reply');
  });
});

describe('spawn_agent tool definition (S-56)', () => {
  const def = UI_TOOL_REGISTRY.spawn_agent;

  it('is blocking, with a role and a task id both required', () => {
    expect(def.kind).toBe('blocking');
    expect(def.publicName).toBe('devia_spawn_agent');
    const schema = def.inputSchema as { required?: string[]; properties?: Record<string, { enum?: string[] }> };
    expect(schema.required).toEqual(['role', 'taskId']);
    expect(schema.properties?.['role']?.enum).toEqual(['implementer', 'reviewer']);
  });

  it('tells the model the worker has no context and works in its own worktree', () => {
    expect(def.description).toMatch(/no context of this conversation/i);
    expect(def.description).toMatch(/own worktree/i);
    expect(def.description).toMatch(/STATUS/);
  });
});

describe('review_dual tool definition (S-69)', () => {
  const def = UI_TOOL_REGISTRY.review_dual;

  it('is blocking and takes only a task id and an optional baseSha: no free-form argument', () => {
    expect(def.kind).toBe('blocking');
    expect(def.publicName).toBe('devia_review_dual');
    const schema = def.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
    expect(schema.required).toEqual(['taskId']);
    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(['baseSha', 'taskId']);
  });

  it('tells the model what a non-approved result means', () => {
    expect(def.description).toMatch(/two different agents/i);
    expect(def.description).toMatch(/approved/i);
    expect(def.description).toMatch(/never approve|do not treat/i);
  });
});

describe('assign_agents tool definition (S-56 T9)', () => {
  const def = UI_TOOL_REGISTRY.assign_agents;

  it('is a blocking tool with optional roles and reassign', () => {
    expect(def.kind).toBe('blocking');
    expect(def.publicName).toBe('devia_assign_agents');
    const schema = def.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
    expect(schema.required ?? []).toEqual([]);
    expect(Object.keys(schema.properties ?? {})).toEqual(['roles', 'reassign']);
  });

  it('says it asks the user once and that the answer is saved for the project', () => {
    expect(def.description).toMatch(/saved for this project/i);
  });
});

describe('routines tool definition (S-96)', () => {
  const def = UI_TOOL_REGISTRY.routines;

  it('is blocking, served by the main process and named devia_routines', () => {
    expect(def.publicName).toBe('devia_routines');
    expect(def.kind).toBe('blocking');
    expect(isServerHandledUiTool('routines')).toBe(true);
  });

  it('requires an op and offers every operation', () => {
    const schema = def.inputSchema as { required: string[]; properties: { op: { enum: string[] } } };
    expect(schema.required).toEqual(['op']);
    expect(schema.properties.op.enum).toEqual(['list', 'create', 'update', 'set_enabled', 'delete', 'runs']);
  });

  it('has no project or openPr parameter: the agent cannot choose either', () => {
    const props = Object.keys((def.inputSchema as { properties: object }).properties);
    expect(props).not.toContain('project');
    expect(props).not.toContain('openPr');
  });
});
