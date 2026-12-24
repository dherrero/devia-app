import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AgentEvent } from '../../../../shared/domain/agent-event';
import { profileFor } from './profile';
import { openAcpSession, toAcpMcpServer, type AcpSessionOptions } from './session';
import type { FakeAcpScript } from './testing/fake-acp-agent';
import { createFakeChild, type FakeChild, type FakeChildOptions } from './testing/fake-child';
import { makePlan, mcpServer } from './testing/fake-plan';

const KIMI = profileFor('kimi');
if (!KIMI) throw new Error('kimi profile missing');

const SIMPLE: FakeAcpScript = {
  turns: [{ steps: [{ type: 'text', text: 'Hola' }, { type: 'usage', inputTokens: 10, outputTokens: 3 }] }],
};

async function waitFor(check: () => boolean, ms = 2000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting for the session');
    await new Promise((r) => setTimeout(r, 5));
  }
}

const idOf = (child: FakeChild, n = 0): string => child.uiRequests[n]?.callId ?? 'missing';
const errorsOf = (child: FakeChild): AgentEvent[] => child.events.filter((e) => e.type === 'error');
const finished = (child: FakeChild): boolean =>
  child.events.some((e) => e.type === 'turn_end' || e.type === 'error');

function start(
  script: FakeAcpScript,
  overrides: Partial<AcpSessionOptions> = {},
  childOptions: FakeChildOptions = {},
): { child: FakeChild; session: ReturnType<typeof openAcpSession> } {
  const child = createFakeChild(script, childOptions);
  const session = openAcpSession({
    io: child.io,
    plan: makePlan({ prompt: 'hello' }),
    profile: KIMI as NonNullable<typeof KIMI>,
    systemPrompt: '',
    mcpServers: [],
    ...overrides,
  });
  return { child, session };
}

const types = (events: AgentEvent[]): string[] => events.map((e) => e.type);

describe('openAcpSession — simple turn', () => {
  it('runs initialize, newSession and prompt in order', async () => {
    const { child } = start(SIMPLE);
    await waitFor(() => finished(child));
    expect(child.record.initialize).toBeDefined();
    expect(child.record.newSession).toMatchObject({ cwd: '/work/project' });
    expect(child.record.prompts).toHaveLength(1);
  });

  it("emits session_started with the agent's session id before any text", async () => {
    const { child } = start(SIMPLE);
    await waitFor(() => finished(child));
    expect(child.events[0]).toEqual({ type: 'session_started', agentSessionId: 'fake-session-1' });
    expect(types(child.events).indexOf('text_delta')).toBeGreaterThan(0);
  });

  it('sends the system prompt as a [System]…[User] header before the user text in the first text block', async () => {
    const { child } = start(SIMPLE, { systemPrompt: 'SYS', plan: makePlan({ prompt: 'hello' }) });
    await waitFor(() => finished(child));
    expect(child.record.prompts[0]).toMatchObject({
      prompt: [{ type: 'text', text: '[System]\nSYS\n\n[User]\nhello' }],
    });
  });

  it('wraps the system text and closes the user text with a reminder when the ask_user mandate is present (S-46)', async () => {
    const system = 'SYS <devia-ask-user-protocol priority="mandatory">x</devia-ask-user-protocol>';
    const { child } = start(SIMPLE, { systemPrompt: system, plan: makePlan({ prompt: 'hello' }) });
    await waitFor(() => finished(child));
    const text = (child.record.prompts[0] as { prompt: Array<{ text: string }> }).prompt[0]!.text;
    expect(text).toContain('<devia-system-prompt priority="mandatory">');
    expect(text.endsWith('</devia-reminder>')).toBe(true);
    expect(text.split('<devia-reminder>')).toHaveLength(2); // exactly once
  });

  it('sends only the user text when the system prompt is empty', async () => {
    const { child } = start(SIMPLE);
    await waitFor(() => finished(child));
    expect(child.record.prompts[0]).toMatchObject({ prompt: [{ type: 'text', text: 'hello' }] });
  });

  it('streams the text and ends with a completed turn_end', async () => {
    const { child } = start(SIMPLE);
    await waitFor(() => finished(child));
    expect(child.events.filter((e) => e.type === 'text_delta')).toEqual([{ type: 'text_delta', delta: 'Hola' }]);
    expect(child.events.at(-1)).toEqual({ type: 'turn_end', stopReason: 'completed' });
    expect(child.events.filter((e) => e.type === 'turn_end')).toHaveLength(1);
  });

  it('emits usage from the prompt response', async () => {
    const { child } = start(SIMPLE);
    await waitFor(() => finished(child));
    expect(child.events).toContainEqual({ type: 'usage', inputTokens: 10, outputTokens: 3 });
    const usageAt = types(child.events).indexOf('usage');
    expect(usageAt).toBeLessThan(types(child.events).indexOf('turn_end'));
  });

  it("passes the profile's client capabilities to initialize", async () => {
    const { child } = start(SIMPLE);
    await waitFor(() => finished(child));
    expect(child.record.initialize).toMatchObject({
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
  });

  it('passes the cwd and the MCP servers to newSession', async () => {
    const server = mcpServer('devia-ui', { command: 'node', args: ['ui.js', '--x'], env: { TOKEN: 'abc' } });
    const { child } = start(SIMPLE, { mcpServers: [server] });
    await waitFor(() => finished(child));
    expect(child.record.newSession).toMatchObject({
      mcpServers: [{ name: 'devia-ui', command: 'node', args: ['ui.js', '--x'], env: [{ name: 'TOKEN', value: 'abc' }] }],
    });
  });

  it("ends the child's stdin after the turn and kills it after the grace period if it is still alive", async () => {
    const { child } = start(SIMPLE, { killGraceMs: 30 });
    await waitFor(() => finished(child));
    await waitFor(() => child.stdin.writableEnded);
    expect(child.kills).toEqual([]);
    await waitFor(() => child.kills.length === 1);
    expect(child.kills).toEqual(['SIGTERM']);
  });

  it('does not kill a child that exits by itself after stdin ends', async () => {
    const { child } = start(SIMPLE, { killGraceMs: 60 }, { exitOnStdinEnd: true });
    await waitFor(() => finished(child));
    await new Promise((r) => setTimeout(r, 120));
    expect(child.kills).toEqual([]);
  });

  it('emits a single error and no turn_end when newSession fails', async () => {
    const { child } = start({ ...SIMPLE, failAt: 'newSession' });
    await waitFor(() => finished(child));
    await new Promise((r) => setTimeout(r, 30));
    expect(child.events.filter((e) => e.type === 'error')).toHaveLength(1);
    expect(child.events.some((e) => e.type === 'turn_end')).toBe(false);
    expect(child.events.some((e) => e.type === 'session_started')).toBe(false);
    expect(child.kills.length).toBeGreaterThan(0);
  });
});

describe('toAcpMcpServer', () => {
  it('serialises env to name/value pairs and keeps args verbatim', () => {
    expect(
      toAcpMcpServer(mcpServer('a', { command: 'cmd', args: ['1', '2'], env: { K: 'V' } })),
    ).toEqual({ name: 'a', command: 'cmd', args: ['1', '2'], env: [{ name: 'K', value: 'V' }] });
    expect(toAcpMcpServer(mcpServer('b')).env).toEqual([]);
  });
});

describe('openAcpSession — tools and permissions', () => {
  const permissionTurn = (extra: FakeAcpScript['turns'][number]['steps'] = [], kind = 'edit', title = 'Write file'): FakeAcpScript => ({
    turns: [{ steps: [{ type: 'permission', toolId: 't1', title, kind }, ...extra] }],
  });
  const outcomes = (child: FakeChild): unknown[] => child.record.permissionAnswers;
  const SELECTED_ALLOW = { outcome: { outcome: 'selected', optionId: 'allow' } };
  const SELECTED_REJECT = { outcome: { outcome: 'selected', optionId: 'reject' } };
  const CANCELLED = { outcome: { outcome: 'cancelled' } };

  it('emits tool_use and tool_result for a tool turn', async () => {
    const { child } = start({ turns: [{ steps: [{ type: 'tool', id: 't1', title: 'Read file', kind: 'read', output: 'ok' }] }] });
    await waitFor(() => finished(child));
    expect(child.events).toContainEqual({ type: 'tool_use', id: 't1', name: 'Read file', input: { title: 'Read file' } });
    expect(child.events).toContainEqual({ type: 'tool_result', toolUseId: 't1', content: 'ok', isError: false });
  });

  it('names an MCP tool mcp__<server>__<tool>', async () => {
    const { child } = start(
      { turns: [{ steps: [{ type: 'tool', id: 't1', title: 'devia-kanban_kanban_list', kind: 'other' }] }] },
      { mcpServers: [mcpServer('devia-kanban')] },
    );
    await waitFor(() => finished(child));
    expect(child.events).toContainEqual(expect.objectContaining({ type: 'tool_use', name: 'mcp__devia-kanban__kanban_list' }));
  });

  it("apply asks: surfaces a card with purpose permission and the agent's options", async () => {
    const { child, session } = start(permissionTurn(), { plan: makePlan({ mode: 'apply' }) });
    await waitFor(() => child.uiRequests.length === 1);
    expect(child.uiRequests[0]).toMatchObject({
      callId: expect.stringContaining('t1'),
      kind: 'select',
      purpose: 'permission',
      title: 'Write file',
      options: [
        { id: 'allow', label: 'Allow' },
        { id: 'reject', label: 'Reject' },
      ],
    });
    expect(session.answer(idOf(child), { kind: 'select', value: 'Allow' })).toBe(true);
    await waitFor(() => finished(child));
    expect(outcomes(child)).toEqual([SELECTED_ALLOW]);
  });

  it('answer() with an optionId resolves it too', async () => {
    const { child, session } = start(permissionTurn());
    await waitFor(() => child.uiRequests.length === 1);
    session.answer(idOf(child), { kind: 'text', text: 'reject' });
    await waitFor(() => finished(child));
    expect(outcomes(child)).toEqual([SELECTED_REJECT]);
  });

  it('answer() with cancel or an unmatched answer denies', async () => {
    const a = start(permissionTurn());
    await waitFor(() => a.child.uiRequests.length === 1);
    expect(a.session.answer(idOf(a.child), { kind: 'cancel' })).toBe(true);
    await waitFor(() => finished(a.child));
    expect(outcomes(a.child)).toEqual([CANCELLED]);

    const b = start(permissionTurn());
    await waitFor(() => b.child.uiRequests.length === 1);
    b.session.answer(idOf(b.child), { kind: 'text', text: 'sure, go ahead' });
    await waitFor(() => finished(b.child));
    expect(outcomes(b.child)).toEqual([CANCELLED]);
  });

  it('answer() for an unknown call id returns false', async () => {
    const { child, session } = start(permissionTurn());
    await waitFor(() => child.uiRequests.length === 1);
    expect(session.answer('nope', { kind: 'select', value: 'Allow' })).toBe(false);
    session.answer(idOf(child), { kind: 'cancel' });
    await waitFor(() => finished(child));
    expect(session.answer(idOf(child), { kind: 'cancel' })).toBe(false);
  });

  it('apply-yolo on desktop answers allow without a card', async () => {
    const { child } = start(permissionTurn(), { plan: makePlan({ mode: 'apply-yolo' }) });
    await waitFor(() => finished(child));
    expect(child.uiRequests).toEqual([]);
    expect(outcomes(child)).toEqual([SELECTED_ALLOW]);
  });

  it('apply-yolo on a REMOTE run still asks', async () => {
    const { child, session } = start(permissionTurn(), { plan: makePlan({ mode: 'apply-yolo', isRemote: true }) });
    await waitFor(() => child.uiRequests.length === 1);
    expect(outcomes(child)).toEqual([]);
    session.answer(idOf(child), { kind: 'select', value: 'Allow' });
    await waitFor(() => finished(child));
    expect(outcomes(child)).toEqual([SELECTED_ALLOW]);
  });

  it('plan rejects an edit permission without a card and the tool ends failed', async () => {
    const { child } = start(
      permissionTurn([{ type: 'tool', id: 't1', title: 'Write file', kind: 'edit' }]),
      { plan: makePlan({ mode: 'plan' }) },
    );
    await waitFor(() => finished(child));
    expect(child.uiRequests).toEqual([]);
    expect(outcomes(child)).toEqual([SELECTED_REJECT]);
    expect(child.events).toContainEqual({ type: 'tool_result', toolUseId: 't1', content: '', isError: true });
  });

  it('plan allows a Devia MCP tool', async () => {
    const { child } = start(permissionTurn([], 'other', 'mcp__devia-kanban__kanban_list'), {
      plan: makePlan({
        mode: 'plan',
        harness: { mcp: { devia: [mcpServer('devia-kanban')], user: [] }, skills: [], subagents: [], isolateExternalMcp: false },
      }),
      mcpServers: [mcpServer('devia-kanban')],
    });
    await waitFor(() => finished(child));
    expect(child.uiRequests).toEqual([]);
    expect(outcomes(child)).toEqual([SELECTED_ALLOW]);
  });

  it.each([
    ['apply', false],
    ['apply-yolo', true],
  ] as const)('when requestUi returns false the permission is denied, never approved (%s, remote=%s)', async (mode, isRemote) => {
    const { child } = start(permissionTurn(), { plan: makePlan({ mode, isRemote }) }, { uiAvailable: false });
    await waitFor(() => finished(child));
    expect(child.uiRequests).toHaveLength(1);
    expect(outcomes(child)).toEqual([SELECTED_REJECT]);
  });

  it('denies with cancelled when no reject option exists and nobody can draw the card', async () => {
    const script: FakeAcpScript = {
      turns: [
        {
          steps: [
            {
              type: 'permission',
              toolId: 't1',
              title: 'Write',
              kind: 'edit',
              options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
            },
          ],
        },
      ],
    };
    const { child } = start(script, {}, { uiAvailable: false });
    await waitFor(() => finished(child));
    expect(outcomes(child)).toEqual([CANCELLED]);
  });

  it('uses a call id that cannot collide with the tool_use id the core already saw', async () => {
    const { child, session } = start({
      turns: [{ steps: [{ type: 'permission', toolId: 't1', title: 'Write file', kind: 'edit', announce: true }] }],
    });
    await waitFor(() => child.uiRequests.length === 1);
    const callId = child.uiRequests[0]?.callId ?? '';
    const toolUse = child.events.find((e) => e.type === 'tool_use');
    expect(toolUse).toMatchObject({ id: 't1' });
    expect(callId).not.toBe('t1');
    expect(session.answer('t1', { kind: 'select', value: 'Allow' })).toBe(false);
    expect(session.answer(callId, { kind: 'select', value: 'Allow' })).toBe(true);
    await waitFor(() => finished(child));
    expect(outcomes(child)).toEqual([SELECTED_ALLOW]);
  });

  it('keeps two permissions for the same tool call apart', async () => {
    const { child, session } = start({
      turns: [{ steps: [
        { type: 'permission', toolId: 't1', title: 'Write a', kind: 'edit' },
        { type: 'permission', toolId: 't1', title: 'Write b', kind: 'edit' },
      ] }],
    });
    await waitFor(() => child.uiRequests.length === 1);
    session.answer(child.uiRequests[0]?.callId ?? '', { kind: 'select', value: 'Allow' });
    await waitFor(() => child.uiRequests.length === 2);
    expect(child.uiRequests[1]?.callId).not.toBe(child.uiRequests[0]?.callId);
    session.answer(child.uiRequests[1]?.callId ?? '', { kind: 'select', value: 'Reject' });
    await waitFor(() => finished(child));
    expect(outcomes(child)).toEqual([SELECTED_ALLOW, SELECTED_REJECT]);
  });

  it('draws no card for a permission request that arrives after the run was aborted', async () => {
    const { child, session } = start(
      { turns: [{ steps: [{ type: 'text', text: 'x' }, { type: 'permission', toolId: 't1', title: 'Write', kind: 'edit', afterMs: 80 }] }] },
      { plan: makePlan({ mode: 'apply' }) },
    );
    await waitFor(() => child.events.some((e) => e.type === 'text_delta'));
    session.abort();
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(child.uiRequests).toEqual([]);
  });

  it('forgets pending permissions when the child closes', async () => {
    const { child, session } = start(permissionTurn());
    await waitFor(() => child.uiRequests.length === 1);
    child.exit(1);
    await waitFor(() => finished(child));
    expect(session.answer(idOf(child), { kind: 'select', value: 'Allow' })).toBe(false);
  });
});

describe('openAcpSession — cancellation, errors and shutdown', () => {
  const HANG: FakeAcpScript = { turns: [{ steps: [{ type: 'text', text: 'partial' }, { type: 'hang' }] }] };
  const errors = (child: FakeChild): AgentEvent[] => child.events.filter((e) => e.type === 'error');
  const settleMs = (ms = 40): Promise<void> => new Promise((r) => setTimeout(r, ms));

  it('abort cancels the session and a hanging turn ends with a cancelled turn_end', async () => {
    const { child, session } = start(HANG);
    await waitFor(() => child.events.some((e) => e.type === 'text_delta'));
    session.abort();
    await waitFor(() => finished(child));
    expect(child.record.cancels).toBe(1);
    expect(child.events.at(-1)).toEqual({ type: 'turn_end', stopReason: 'cancelled' });
    expect(errors(child)).toEqual([]);
  });

  it('abort is idempotent and silent (no error event)', async () => {
    const { child, session } = start(HANG);
    await waitFor(() => child.events.some((e) => e.type === 'text_delta'));
    session.abort();
    session.abort();
    await waitFor(() => finished(child));
    await settleMs();
    expect(child.record.cancels).toBe(1);
    expect(errors(child)).toEqual([]);
    expect(child.events.filter((e) => e.type === 'turn_end')).toHaveLength(1);
  });

  it('abort before the session exists does not throw and emits nothing', async () => {
    const { child, session } = start(HANG);
    expect(() => session.abort()).not.toThrow();
    await settleMs(60);
    expect(errors(child)).toEqual([]);
    expect(child.events.some((e) => e.type === 'turn_end')).toBe(false);
    expect(child.record.prompts).toEqual([]);
  });

  it('an initialize rejection yields one error, kills the child and emits no turn_end', async () => {
    const { child } = start({ ...SIMPLE, failAt: 'initialize' });
    await waitFor(() => finished(child));
    await settleMs();
    expect(errors(child)).toEqual([{ type: 'error', message: expect.stringContaining('scripted failure') }]);
    expect(child.events.some((e) => e.type === 'turn_end')).toBe(false);
    expect(child.kills).toEqual(['SIGTERM']);
  });

  it("a prompt rejection yields one error with the agent's message", async () => {
    const { child } = start({ ...SIMPLE, failAt: 'prompt' });
    await waitFor(() => finished(child));
    await settleMs();
    expect(errors(child)).toEqual([{ type: 'error', message: expect.stringContaining('scripted failure') }]);
    expect(child.events.some((e) => e.type === 'turn_end')).toBe(false);
  });

  it('the child crashing mid-turn yields one "exited before completion" error', async () => {
    const { child } = start({ turns: [{ steps: [{ type: 'text', text: 'x' }, { type: 'crash' }] }] });
    await waitFor(() => finished(child));
    await settleMs();
    expect(errors(child)).toEqual([{ type: 'error', message: 'ACP session exited before completion' }]);
    expect(child.events.some((e) => e.type === 'turn_end')).toBe(false);
  });

  it('stdout closing right after session_started yields the error and no hang', async () => {
    const { child } = start(HANG);
    await waitFor(() => child.events.some((e) => e.type === 'session_started'));
    child.stdout.end();
    await waitFor(() => finished(child));
    await settleMs();
    expect(errors(child)).toHaveLength(1);
    expect(errors(child)[0]).toMatchObject({ message: 'ACP session exited before completion' });
  });

  it('emits nothing after turn_end, not even when the child later exits', async () => {
    const { child } = start(SIMPLE, { killGraceMs: 20 });
    await waitFor(() => finished(child));
    const count = child.events.length;
    await waitFor(() => child.kills.length === 1);
    await settleMs();
    expect(child.events).toHaveLength(count);
    expect(child.events.filter((e) => e.type === 'turn_end')).toHaveLength(1);
  });

  it('a pending permission is cancelled when the turn is aborted', async () => {
    const { child, session } = start({
      turns: [{ steps: [{ type: 'permission', toolId: 't1', title: 'Write', kind: 'edit' }, { type: 'hang' }] }],
    });
    await waitFor(() => child.uiRequests.length === 1);
    session.abort();
    await waitFor(() => finished(child));
    expect(child.record.permissionAnswers).toEqual([{ outcome: { outcome: 'cancelled' } }]);
    expect(session.answer(idOf(child), { kind: 'select', value: 'Allow' })).toBe(false);
  });

  it('flush() after close is a safe no-op', async () => {
    const { child, session } = start(SIMPLE, { killGraceMs: 20 });
    await waitFor(() => child.kills.length === 1);
    expect(() => session.flush()).not.toThrow();
  });
});

describe('openAcpSession — resume', () => {
  const NATIVE = { ...(KIMI as NonNullable<typeof KIMI>), continuity: 'native' as const };
  const HISTORY = [
    { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'old question' } },
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'old answer' } },
    { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'old thought' } },
    { sessionUpdate: 'tool_call', toolCallId: 'old1', title: 'Read file', kind: 'read', status: 'pending' },
    { sessionUpdate: 'tool_call_update', toolCallId: 'old1', status: 'completed' },
  ];
  const resumable: FakeAcpScript = {
    history: HISTORY,
    turns: [{ steps: [{ type: 'text', text: 'new answer' }] }],
  };
  const resume = (script: FakeAcpScript, over: Partial<AcpSessionOptions> = {}) =>
    start(script, { profile: NATIVE, plan: makePlan({ resumeSessionId: 'saved-1' }), ...over });

  it('loads the saved session when native, resumable and the agent supports loadSession', async () => {
    const { child } = resume(resumable);
    await waitFor(() => finished(child));
    expect(child.record.loadSession).toMatchObject({ sessionId: 'saved-1', cwd: '/work/project' });
    expect(child.record.newSession).toBeUndefined();
    expect(child.record.prompts).toHaveLength(1);
    expect((child.record.prompts[0] as { sessionId: string }).sessionId).toBe('saved-1');
  });

  it('the replayed history is not emitted as events', async () => {
    const { child } = resume(resumable);
    await waitFor(() => finished(child));
    const text = child.events.filter((e) => e.type === 'text_delta');
    expect(text).toEqual([{ type: 'text_delta', delta: 'new answer' }]);
    expect(types(child.events)).not.toContain('thinking_delta');
    expect(types(child.events)).not.toContain('tool_use');
    expect(types(child.events)).not.toContain('tool_result');
  });

  it('the new turn after a load streams normally and session_started carries the resumed id', async () => {
    const { child } = resume(resumable);
    await waitFor(() => finished(child));
    expect(child.events[0]).toEqual({ type: 'session_started', agentSessionId: 'saved-1' });
    expect(child.events.at(-1)).toEqual({ type: 'turn_end', stopReason: 'completed' });
  });

  it('falls back to newSession with a status when loadSession fails', async () => {
    const { child } = resume({ ...resumable, failAt: 'loadSession' });
    await waitFor(() => finished(child));
    expect(child.events).toContainEqual({ type: 'status', label: 'No se encontró la sesión anterior; se empieza una nueva', notice: true });
    expect(child.record.newSession).toBeDefined();
    expect(child.events).toContainEqual({ type: 'session_started', agentSessionId: 'fake-session-1' });
    expect(child.events.at(-1)).toEqual({ type: 'turn_end', stopReason: 'completed' });
    expect(errorsOf(child)).toEqual([]);
  });

  it('a replay-continuity profile never calls loadSession even with a resume id', async () => {
    const { child } = start(resumable, { plan: makePlan({ resumeSessionId: 'saved-1' }) });
    await waitFor(() => finished(child));
    expect(child.record.loadSession).toBeUndefined();
    expect(child.record.newSession).toBeDefined();
  });

  it('a native profile with an agent without loadSession starts a new session and warns once', async () => {
    const { child } = resume({ ...resumable, capabilities: { loadSession: false } });
    await waitFor(() => finished(child));
    expect(child.record.loadSession).toBeUndefined();
    expect(child.record.newSession).toBeDefined();
    const warnings = child.events.filter(
      (e) => e.type === 'status' && e.label.startsWith('El agente no puede reanudar sesiones'),
    );
    expect(warnings).toHaveLength(1);
  });

  it('no resume id means newSession', async () => {
    const { child } = start(resumable, { profile: NATIVE });
    await waitFor(() => finished(child));
    expect(child.record.loadSession).toBeUndefined();
    expect(child.record.newSession).toBeDefined();
    expect(child.events.filter((e) => e.type === 'status' && e.label !== 'streaming')).toEqual([]);
  });
});

describe('openAcpSession — images, modes and model', () => {
  const MODAL = { ...(KIMI as NonNullable<typeof KIMI>), modeIds: { plan: 'plan', apply: 'default' } };
  const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
  const dirs: string[] = [];
  const tmp = (name: string, data: Buffer | string): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acp-img-'));
    dirs.push(dir);
    const file = path.join(dir, name);
    writeFileSync(file, data);
    return file;
  };
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  const promptBlocks = (child: FakeChild): { type: string; [k: string]: unknown }[] =>
    (child.record.prompts[0] as { prompt: { type: string }[] }).prompt;

  it('sends an image block with base64 and mime when the agent supports images', async () => {
    const file = tmp('shot.png', PNG);
    const { child } = start(SIMPLE, { plan: makePlan({ imagePaths: [file] }) });
    await waitFor(() => finished(child));
    expect(promptBlocks(child)[1]).toMatchObject({ type: 'image', mimeType: 'image/png', data: PNG.toString('base64') });
  });

  it('maps each known extension to its mime type', async () => {
    const files = ['a.jpg', 'b.jpeg', 'c.gif', 'd.webp'].map((n) => tmp(n, PNG));
    const { child } = start(SIMPLE, { plan: makePlan({ imagePaths: files }) });
    await waitFor(() => finished(child));
    expect(promptBlocks(child).slice(1).map((b) => b['mimeType'])).toEqual([
      'image/jpeg',
      'image/jpeg',
      'image/gif',
      'image/webp',
    ]);
  });

  it('degrades to resource_link when the agent does not advertise image support', async () => {
    const file = tmp('shot.png', PNG);
    const { child } = start(
      { ...SIMPLE, capabilities: { promptCapabilities: { image: false } } },
      { plan: makePlan({ imagePaths: [file] }) },
    );
    await waitFor(() => finished(child));
    expect(promptBlocks(child)[1]).toMatchObject({ type: 'resource_link', name: 'shot.png', uri: `file://${file}` });
  });

  it('degrades an unreadable or unknown-extension image to resource_link without throwing', async () => {
    const odd = tmp('pic.bmp', PNG);
    const missing = path.join(tmpdir(), 'acp-missing-dir', 'gone.png');
    const { child } = start(SIMPLE, { plan: makePlan({ imagePaths: [odd, missing] }) });
    await waitFor(() => finished(child));
    expect(promptBlocks(child).slice(1)).toMatchObject([
      { type: 'resource_link', name: 'pic.bmp' },
      { type: 'resource_link', name: 'gone.png' },
    ]);
    expect(child.events.at(-1)).toMatchObject({ type: 'turn_end' });
  });

  it('image blocks come after the text block', async () => {
    const file = tmp('shot.png', PNG);
    const { child } = start(SIMPLE, { plan: makePlan({ imagePaths: [file] }) });
    await waitFor(() => finished(child));
    expect(promptBlocks(child).map((b) => b.type)).toEqual(['text', 'image']);
  });

  it('sets the agent mode mapped from the Devia mode when the agent offers it', async () => {
    const { child } = start(
      { ...SIMPLE, modes: [{ id: 'default' }, { id: 'plan' }] },
      { profile: MODAL, plan: makePlan({ mode: 'plan' }) },
    );
    await waitFor(() => finished(child));
    expect(child.record.setModes).toEqual([{ sessionId: 'fake-session-1', modeId: 'plan' }]);
  });

  it('does not set a mode the agent does not advertise', async () => {
    const a = start({ ...SIMPLE, modes: [{ id: 'default' }] }, { profile: MODAL, plan: makePlan({ mode: 'plan' }) });
    await waitFor(() => finished(a.child));
    expect(a.child.record.setModes).toEqual([]);
    const b = start(SIMPLE, { profile: MODAL, plan: makePlan({ mode: 'plan' }) });
    await waitFor(() => finished(b.child));
    expect(b.child.record.setModes).toEqual([]);
    expect(errorsOf(b.child)).toEqual([]);
  });

  it('sets the requested model before prompting', async () => {
    const { child } = start(SIMPLE, { plan: makePlan({ model: 'kimi-k2' }) });
    await waitFor(() => finished(child));
    expect(child.record.setModels[0]).toMatchObject({ configId: 'model', value: 'kimi-k2' });
  });

  it('continues with the default model and emits one status when setModel is unsupported', async () => {
    const { child } = start({ ...SIMPLE, modelSupport: 'none' }, { plan: makePlan({ model: 'kimi-k2' }) });
    await waitFor(() => finished(child));
    const notes = child.events.filter(
      (e) => e.type === 'status' && e.label === 'El agente no permite elegir modelo; se usa el suyo por defecto',
    );
    expect(notes).toHaveLength(1);
    expect(child.events.at(-1)).toMatchObject({ type: 'turn_end', stopReason: 'completed' });
  });

  it('skips setModel for model default or null', async () => {
    const a = start(SIMPLE, { plan: makePlan({ model: 'default' }) });
    await waitFor(() => finished(a.child));
    const b = start(SIMPLE, { plan: makePlan({ model: null }) });
    await waitFor(() => finished(b.child));
    expect(a.child.record.setModels).toEqual([]);
    expect(b.child.record.setModels).toEqual([]);
  });
});
