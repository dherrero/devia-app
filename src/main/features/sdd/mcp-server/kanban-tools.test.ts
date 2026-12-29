import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { KanbanStore } from '../kanban/infrastructure/kanban-store';
import { KanbanUseCase } from '../kanban/application/kanban.use-case';
import { KANBAN_TOOLS, advertisedKanbanTools, callKanbanTool, callKanbanToolAsync, parseToolAllowlist } from './kanban-tools';
import type { VerificationPorts } from '../verification/verification-ports';

describe('kanban MCP tools (T5)', () => {
  let dir: string;
  let store: KanbanStore;
  let deps: { useCase: KanbanUseCase; store: KanbanStore; projectPath: string };
  const project = '/tmp/mcp-demo';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-mcp-'));
    store = new KanbanStore(() => dir);
    deps = { useCase: new KanbanUseCase(store), store, projectPath: project };
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('advertises every tool with a name + input schema', () => {
    expect(KANBAN_TOOLS.length).toBeGreaterThanOrEqual(13);
    for (const t of KANBAN_TOOLS) {
      expect(t.name).toMatch(/^kanban_/);
      expect(t.inputSchema['type']).toBe('object');
    }
    const names = KANBAN_TOOLS.map((t) => t.name);
    for (const n of ['kanban_update_task', 'kanban_archive_spec', 'kanban_reopen_spec', 'kanban_list_specs']) {
      expect(names).toContain(n);
    }
  });

  it('creates a spec then a task and lists the board', () => {
    const specMsg = callKanbanTool(deps, 'kanban_create_spec', { title: 'Auth' });
    expect(specMsg).toContain('S-1');
    const taskMsg = callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'Login' });
    expect(taskMsg).toContain('T-1');

    const listed = JSON.parse(callKanbanTool(deps, 'kanban_list', {}));
    expect(listed.specs).toHaveLength(1);
    expect(listed.tasks).toHaveLength(1);
  });

  it('moves and closes a task', () => {
    callKanbanTool(deps, 'kanban_create_spec', { title: 'S' });
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'X' });
    callKanbanTool(deps, 'kanban_move_task', { taskId: 'T-1', column: 'in_progress' });
    callKanbanTool(deps, 'kanban_close_task', { taskId: 'T-1', commit: 'abc1234' });

    const view = JSON.parse(callKanbanTool(deps, 'kanban_get_task', { taskId: 'T-1' }));
    expect(view.column).toBe('done');
    expect(view.closingCommit).toBe('abc1234');
  });

  it('request_user_input blocks the task on the user', () => {
    callKanbanTool(deps, 'kanban_create_spec', { title: 'S' });
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'X' });
    callKanbanTool(deps, 'kanban_move_task', { taskId: 'T-1', column: 'in_progress' });
    const msg = callKanbanTool(deps, 'kanban_request_user_input', { taskId: 'T-1', question: '¿Qué color?' });
    expect(msg).toContain('blocked');

    const view = JSON.parse(callKanbanTool(deps, 'kanban_get_task', { taskId: 'T-1' }));
    expect(view.column).toBe('blocked');
    expect(view.blockReason).toBe('user');
  });

  it('rejects an invalid column and unknown tool', () => {
    callKanbanTool(deps, 'kanban_create_spec', { title: 'S' });
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'X' });
    expect(() => callKanbanTool(deps, 'kanban_move_task', { taskId: 'T-1', column: 'nope' })).toThrow();
    expect(() => callKanbanTool(deps, 'kanban_does_not_exist', {})).toThrow();
  });

  it('kanban_update_task fixes a wrong dependency and unblocks (T-139)', () => {
    callKanbanTool(deps, 'kanban_create_spec', { title: 'S' });
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'dep' });        // T-1
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'real-dep' });    // T-2
    // T-3 created depending on the WRONG task (T-1) → blocked.
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'work', dependsOn: ['T-1'], column: 'todo' });
    let v = JSON.parse(callKanbanTool(deps, 'kanban_get_task', { taskId: 'T-3' }));
    expect(v.column).toBe('blocked');

    // Fix: clear the dependency entirely → unblocks back to todo.
    callKanbanTool(deps, 'kanban_update_task', { taskId: 'T-3', dependsOn: [] });
    v = JSON.parse(callKanbanTool(deps, 'kanban_get_task', { taskId: 'T-3' }));
    expect(v.column).toBe('todo');
    expect(v.dependsOn).toHaveLength(0);

    expect(() => callKanbanTool(deps, 'kanban_update_task', { taskId: 'T-999', title: 'x' })).toThrow();
  });

  it('archives and reopens a spec, hiding it from list/list_specs (T-140)', () => {
    callKanbanTool(deps, 'kanban_create_spec', { title: 'A' });   // S-1
    callKanbanTool(deps, 'kanban_create_spec', { title: 'B' });   // S-2
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-2', title: 'x' });
    callKanbanTool(deps, 'kanban_close_task', { taskId: 'T-1' });

    expect(callKanbanTool(deps, 'kanban_archive_spec', { specId: 'S-2' })).toContain('Archived');
    const specs = JSON.parse(callKanbanTool(deps, 'kanban_list_specs', {}));
    expect(specs.map((s: { id: string }) => s.id)).toEqual(['S-1']);
    const listed = JSON.parse(callKanbanTool(deps, 'kanban_list', {}));
    expect(listed.specs).toHaveLength(1);
    expect(listed.tasks).toHaveLength(0);

    // includeArchived surfaces it again.
    expect(JSON.parse(callKanbanTool(deps, 'kanban_list_specs', { includeArchived: true }))).toHaveLength(2);

    callKanbanTool(deps, 'kanban_reopen_spec', { specId: 'S-2' });
    expect(JSON.parse(callKanbanTool(deps, 'kanban_list_specs', {}))).toHaveLength(2);
  });

  it('archive_spec refuses open tasks unless forced (T-140)', () => {
    callKanbanTool(deps, 'kanban_create_spec', { title: 'A' });
    callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: 'open', column: 'todo' });
    expect(() => callKanbanTool(deps, 'kanban_archive_spec', { specId: 'S-1' })).toThrow();
    expect(callKanbanTool(deps, 'kanban_archive_spec', { specId: 'S-1', force: true })).toContain('Archived');
  });

  it('kanban_list paginates and filters (T-141)', () => {
    callKanbanTool(deps, 'kanban_create_spec', { title: 'S' });
    for (let i = 0; i < 4; i++) callKanbanTool(deps, 'kanban_create_task', { specId: 'S-1', title: `t${i}`, column: 'todo' });

    const page = JSON.parse(callKanbanTool(deps, 'kanban_list', { limit: 2, offset: 0 }));
    expect(page.total).toBe(4);
    expect(page.tasks).toHaveLength(2);
    expect(page.hasMore).toBe(true);
    expect(page.tasks[0]).not.toHaveProperty('body');

    const verbose = JSON.parse(callKanbanTool(deps, 'kanban_list', { verbose: true, limit: 1 }));
    expect(verbose.tasks[0]).toHaveProperty('body');

    expect(() => callKanbanTool(deps, 'kanban_list', { column: 'nope' })).toThrow();
  });
});

describe('advertisedKanbanTools (S-16 T-188)', () => {
  it('advertises only the bootstrap tools on an empty board', () => {
    const names = advertisedKanbanTools(true).map((t) => t.name);
    expect(names).toEqual(['kanban_create_spec', 'kanban_create_task']);
  });

  it('advertises the full surface once the board has content', () => {
    expect(advertisedKanbanTools(false)).toBe(KANBAN_TOOLS);
    expect(advertisedKanbanTools(false).length).toBeGreaterThan(2);
  });

  it('bootstrap tools are a real subset of the full surface', () => {
    const full = new Set(KANBAN_TOOLS.map((t) => t.name));
    for (const t of advertisedKanbanTools(true)) expect(full.has(t.name)).toBe(true);
  });
});

describe('kanban verification tools (S-68)', () => {
  let dir: string;
  let store: KanbanStore;
  const project = '/tmp/mcp-verify';
  const command = { id: 'test', label: 'Tests', command: 'npm', args: ['test'] };
  const ok = { id: 'test', exitCode: 0, timedOut: false, durationMs: 5, outputDigest: 'd', tail: 'ok', logPath: '/x' };

  function ports(over: Partial<VerificationPorts> = {}): VerificationPorts {
    return {
      load: () => ({ mode: 'warn', commands: [command] }),
      head: () => 'abc1234567',
      run: async () => [ok],
      now: () => '2026-11-30T00:00:00.000Z',
      ...over,
    };
  }
  function depsWith(p?: VerificationPorts) {
    return { useCase: new KanbanUseCase(store), store, projectPath: project, ...(p ? { verification: p } : {}) };
  }
  function oneTask(): string {
    const d = depsWith();
    d.useCase.createSpec(project, 's', '');
    return d.useCase.createTask(project, 'S-1', 't', '').id;
  }

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-mcp-verify-'));
    store = new KanbanStore(() => dir);
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('the verify tool takes only a task id: no way to pass a command', () => {
    const tool = KANBAN_TOOLS.find((t) => t.name === 'kanban_verify_task');
    expect(Object.keys((tool?.inputSchema['properties'] as Record<string, unknown>) ?? {})).toEqual(['taskId']);
  });

  it('verify refuses when the project has no commands configured', async () => {
    const id = oneTask();
    const d = depsWith(ports({ load: () => undefined }));
    await expect(callKanbanToolAsync(d, 'kanban_verify_task', { taskId: id })).rejects.toThrow('not configured');
  });

  it('verify stores a receipt bound to HEAD and reports each command', async () => {
    const id = oneTask();
    const text = await callKanbanToolAsync(depsWith(ports()), 'kanban_verify_task', { taskId: id });
    expect(text).toContain('test: ok');
    expect(text).toContain('passed');
    const v = store.taskView(project, id);
    expect(v?.verification?.commit).toBe('abc1234567');
    expect(v?.verification?.passed).toBe(true);
  });

  it('verify reports failures and timeouts', async () => {
    const id = oneTask();
    const bad = ports({ run: async () => [{ ...ok, exitCode: 2 }, { ...ok, id: 'b', exitCode: null, timedOut: true }] });
    const text = await callKanbanToolAsync(depsWith(bad), 'kanban_verify_task', { taskId: id });
    expect(text).toContain('test: exit 2');
    expect(text).toContain('b: timeout');
    expect(text).toContain('failed');
    expect(store.taskView(project, id)?.verification?.passed).toBe(false);
  });

  it('verify rejects an unknown task and never runs anything', async () => {
    let ran = false;
    const d = depsWith(ports({ run: async () => { ran = true; return [ok]; } }));
    await expect(callKanbanToolAsync(d, 'kanban_verify_task', { taskId: 'T-9' })).rejects.toThrow('not found');
    expect(ran).toBe(false);
  });

  it('warn mode closes with a visible mark when there is no receipt', () => {
    const id = oneTask();
    const text = callKanbanTool(depsWith(ports()), 'kanban_close_task', { taskId: id });
    expect(text).toBe(`Closed ${id} (unverified).`);
    expect(store.taskView(project, id)?.verificationStatus).toBe('unverified');
  });

  it('warn mode closes plainly after a green receipt for the current commit', async () => {
    const id = oneTask();
    const d = depsWith(ports());
    await callKanbanToolAsync(d, 'kanban_verify_task', { taskId: id });
    expect(callKanbanTool(d, 'kanban_close_task', { taskId: id })).toBe(`Closed ${id}.`);
    expect(store.taskView(project, id)?.verificationStatus).toBe('verified');
  });

  it('a receipt for an older commit counts as unverified', async () => {
    const id = oneTask();
    await callKanbanToolAsync(depsWith(ports()), 'kanban_verify_task', { taskId: id });
    const moved = depsWith(ports({ head: () => 'fffffff000' }));
    expect(callKanbanTool(moved, 'kanban_close_task', { taskId: id })).toContain('(unverified)');
  });

  it('block mode refuses without a green current receipt and leaves the task open', async () => {
    const id = oneTask();
    const block = ports({ load: () => ({ mode: 'block', commands: [command] }) });
    expect(() => callKanbanTool(depsWith(block), 'kanban_close_task', { taskId: id })).toThrow('kanban_verify_task');
    expect(store.taskView(project, id)?.column).not.toBe('done');
    await callKanbanToolAsync(depsWith(block), 'kanban_verify_task', { taskId: id });
    expect(callKanbanTool(depsWith(block), 'kanban_close_task', { taskId: id })).toBe(`Closed ${id}.`);
  });

  it('moving a task to done goes through the same gate as closing it', async () => {
    const id = oneTask();
    const block = ports({ load: () => ({ mode: 'block', commands: [command] }) });
    expect(() => callKanbanTool(depsWith(block), 'kanban_move_task', { taskId: id, column: 'done' })).toThrow('kanban_verify_task');
    expect(store.taskView(project, id)?.column).not.toBe('done');
    const warn = callKanbanTool(depsWith(ports()), 'kanban_move_task', { taskId: id, column: 'done' });
    expect(warn).toContain('(unverified)');
    expect(store.taskView(project, id)?.verificationStatus).toBe('unverified');
  });

  it('moving to another column, or without ports, is unaffected', () => {
    const id = oneTask();
    const block = ports({ load: () => ({ mode: 'block', commands: [command] }) });
    expect(callKanbanTool(depsWith(block), 'kanban_move_task', { taskId: id, column: 'in_progress' })).toBe(`Moved ${id} to in_progress.`);
    expect(callKanbanTool(depsWith(), 'kanban_move_task', { taskId: id, column: 'done' })).toBe(`Moved ${id} to done.`);
  });

  it('an unreadable or invalid configuration never opens the gate: close, move-to-done and verify all refuse', async () => {
    const id = oneTask();
    const bad = ports({ load: () => 'invalid' });
    expect(() => callKanbanTool(depsWith(bad), 'kanban_close_task', { taskId: id })).toThrow('invalid');
    expect(() => callKanbanTool(depsWith(bad), 'kanban_move_task', { taskId: id, column: 'done' })).toThrow('invalid');
    await expect(callKanbanToolAsync(depsWith(bad), 'kanban_verify_task', { taskId: id })).rejects.toThrow('invalid');
    expect(store.taskView(project, id)?.column).not.toBe('done');
  });

  it('a long verification does not overwrite what was written to the board meanwhile', async () => {
    const id = oneTask();
    const other = new KanbanUseCase(new KanbanStore(() => dir));
    const slow = ports({
      run: async () => {
        other.comment(project, id, 'user', 'written while the commands ran');
        return [ok];
      },
    });
    await callKanbanToolAsync(depsWith(slow), 'kanban_verify_task', { taskId: id });
    const thread = store.taskView(project, id)?.thread.map((m) => m.body) ?? [];
    expect(thread).toContain('written while the commands ran');
    expect(store.taskView(project, id)?.verification?.passed).toBe(true);
  });

  it('without ports (or with nothing configured) closing behaves exactly as before', () => {
    const id = oneTask();
    expect(callKanbanTool(depsWith(), 'kanban_close_task', { taskId: id })).toBe(`Closed ${id}.`);
    const id2 = (() => { const d = depsWith(); return d.useCase.createTask(project, 'S-1', 'u', '').id; })();
    const none = depsWith(ports({ load: () => undefined }));
    expect(callKanbanTool(none, 'kanban_close_task', { taskId: id2 })).toBe(`Closed ${id2}.`);
    expect(store.taskView(project, id2)?.verificationStatus).toBeUndefined();
  });
});

describe('kanban tool allowlist', () => {
  let dir: string;
  let store: KanbanStore;
  let useCase: KanbanUseCase;
  const project = '/tmp/mcp-allow';
  const allowedTools = ['kanban_get_task', 'kanban_comment'];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-mcp-'));
    store = new KanbanStore(() => dir);
    useCase = new KanbanUseCase(store);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('advertises exactly the allowed tools, on an empty board too', () => {
    for (const empty of [true, false]) {
      expect(advertisedKanbanTools(empty, allowedTools).map((t) => t.name).sort()).toEqual(['kanban_comment', 'kanban_get_task']);
    }
  });

  it('ignores unknown names and allows nothing for an empty list', () => {
    expect(advertisedKanbanTools(false, ['kanban_comment', 'nope']).map((t) => t.name)).toEqual(['kanban_comment']);
    expect(advertisedKanbanTools(false, [])).toEqual([]);
    expect(advertisedKanbanTools(true, [])).toEqual([]);
  });

  it('refuses a call outside the allowlist without touching the board', async () => {
    const deps = { useCase, store, projectPath: project };
    const spec = useCase.createSpec(project, 'Auth', '');
    const task = useCase.createTask(project, spec.id, 'Login', '', [], { column: 'todo' });
    const before = JSON.stringify(store.load(project));
    for (const list of [allowedTools, []]) {
      await expect(
        callKanbanToolAsync({ ...deps, allowedTools: list }, 'kanban_close_task', { taskId: task.id }),
      ).rejects.toThrow(/not available/);
    }
    await expect(callKanbanToolAsync({ ...deps, allowedTools }, 'kanban_verify_task', { taskId: task.id })).rejects.toThrow(/not available/);
    store.invalidate(project);
    expect(JSON.stringify(store.load(project))).toBe(before);
    await expect(callKanbanToolAsync({ ...deps, allowedTools }, 'kanban_get_task', { taskId: task.id })).resolves.toContain('Login');
  });

  it('parses the --tools value', () => {
    expect(parseToolAllowlist('kanban_get_task,kanban_comment')).toEqual(allowedTools);
    expect(parseToolAllowlist('')).toEqual([]);
    expect(parseToolAllowlist(undefined)).toEqual([]);
  });
});
