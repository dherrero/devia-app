import * as fs from 'node:fs';
import * as path from 'node:path';

import type { RunId } from '../../../../shared/domain/agent';
import type { QuestionPrompt } from '../../../../shared/contracts/events';
import { normalizeAskUserQuestionInput } from '../../../../shared/domain/question-ask';
import type { AssignQuestion } from '../../../../shared/domain/cross-agent';
import { buildAskUserCard, buildAssignCard, buildConfirmCard, buildPlanCard, buildReviewCard, type RemoteCard } from '../../../../shared/domain/remote-card';
import type { RunMode } from '../../../../shared/domain/run-capabilities';
import {
  classifyUiDecision,
  isBlockingUiTool,
  isServerHandledUiTool,
  normalizeAssignAgentsInput,
  normalizeReviewDualInput,
  normalizeSpawnAgentInput,
  normalizeUiToolInput,
  normalizeWaitInput,
  type AssignAgentsInput,
  type ConfirmInput,
  type PlanApproveInput, type RequestReviewInput,
  type ReviewDualInput,
  type SpawnAgentInput,
  renderConfirmResult,
  renderWaitResult,
  uiToolPublicName,
  type NormalizedSendFile,
  type UiToolName,
} from '../../../../shared/domain/ui-tools';
import {
  isRequestFileName,
  readUiRequest,
  removeUiCall,
  writeUiAnswer,
} from '../../../shared/ui-rendezvous';
import type { AgentAnswer, AgentUiRequest } from '../../agents/domain';
import type { AgentAuditLog } from '../../security/audit-log';
import { auditSendFile, type RunFileGate } from '../../../shared/outbound-file-gate';
import type { AgentProcessHandle, AnswerSource } from '../domain/ports';
import { REMOTE_QUESTION_UNAVAILABLE_ANSWER } from '../infrastructure/remote-protocol';
import type { RunInstructionHandlers } from './run-instruction.use-case';

/**
 * Claude Code removed this tool from headless runs (Devia asks through
 * `devia_ask_user` instead). Kept as a safety net for any agent that still
 * exposes a built-in picker under this name.
 */
export const ASK_USER_QUESTION_TOOL = 'AskUserQuestion';

export interface RunInteractionContext {
  readonly runId: RunId;
  readonly agentId: string;
  readonly projectName: string;
  /** Base checkout: the identity of the "always allow" grants. */
  readonly projectCheckout: string;
  readonly cwd: string;
  /** Per-run `devia-ui` rendezvous directory. */
  readonly uiDir: string;
  readonly mode: RunMode;
  readonly isRemote: boolean;
  /**
   * S-77: a DESKTOP run whose relay is connected: `ask_user`, `confirm` and
   * `assign_agents` are drawn on the desktop AND published to the chat, and the
   * first answer wins. Never set together with `isRemote`.
   */
  readonly fanOut?: boolean;
  /** The `devia-ui` tools this run was given (decided before the prompt). */
  readonly advertised: readonly UiToolName[];
  /**
   * S-32: this run's send-file policy (`canSendFiles`, `sendRoots`) and
   * counter. Every `devia_send_file` request is revalidated through it before
   * it reaches the handlers; absent ⇒ every request is refused.
   */
  readonly files?: RunFileGate;
  readonly timeoutMs: number;
  /**
   * S-56: runs a cross-agent worker for `devia_spawn_agent`; the returned text
   * is the tool result. Absent ⇒ the tool is not served.
   */
  readonly spawnWorker?: (input: SpawnAgentInput) => Promise<string>;
  /** S-69: runs the two independent reviewers for `devia_review_dual`; the returned text is the answer. */
  readonly reviewDual?: (input: ReviewDualInput) => Promise<string>;
  /**
   * S-96: serves `devia_routines`. Already bound to this run's project and run key by the
   * runner, so nothing the agent passes can change either. Absent ⇒ the tool is not served.
   */
  readonly routines?: (input: unknown) => { text: string; isError?: boolean };
  /** S-56: how often the idle watchdog is nudged while a worker runs (default 30 s). */
  readonly workerHeartbeatMs?: number;
  /**
   * S-56 T9: decides what `devia_assign_agents` asks (or answers from the
   * project's saved choice) and saves the answer. Absent ⇒ the tool is not served.
   */
  readonly assignAgents?: {
    prepare(input: AssignAgentsInput): Promise<
      { kind: 'cached'; text: string } | { kind: 'ask'; question: AssignQuestion; mainAgentId: string }
    >;
    finish(question: AssignQuestion, answerText: string): Promise<string>;
  };
  readonly handlers: Pick<
    RunInstructionHandlers,
    'onQuestionAsk' | 'onUiToolRequest' | 'onRunFileRejected' | 'onRemoteAsk' | 'onCardAnswered'
  >;
  readonly auditLog?: AgentAuditLog;
  readonly isConfirmationGranted?: (projectAbs: string, action: string) => boolean;
  readonly grantConfirmation?: (projectAbs: string, action: string, agentId: string) => void;
}

/**
 * Everything one run needs to put a question in front of the user and carry
 * the answer back (S-25, S-30) — agent-agnostic:
 *
 * - `devia-ui` tools: polls the rendezvous directory, draws each card once,
 *   writes the answer file;
 * - dialogs the agent raised natively (`AgentUiRequest`), and an agent's own
 *   built-in `AskUserQuestion` picker;
 * - one kill timer for whatever blocking card is pending;
 * - one routing point for the renderer's answer (`answer`).
 */
export class RunInteraction {
  /** Tool-use / call ids already handled: a card is drawn ONCE (S-28 T-333). */
  private readonly seen = new Set<string>();
  private readonly askUserQuestionPrompts = new Map<string, QuestionPrompt[]>();
  /** Blocking `devia-ui` calls awaiting the user (answered by rendezvous). */
  private readonly pendingUiCalls = new Map<string, UiToolName>();
  /** The action each live confirm asked about, so "always" knows what to persist. */
  private readonly pendingConfirmActions = new Map<string, string>();
  /** Dialogs the agent raised natively (answered through its own channel). */
  private readonly nativeUiRequests = new Map<string, AgentUiRequest>();
  private readonly uiToolHandlers: Partial<Record<UiToolName, (callId: string, input: unknown) => void>> = {};
  private questionTimer: ReturnType<typeof setTimeout> | null = null;
  private poller: ReturnType<typeof setInterval> | null = null;
  private handle: AgentProcessHandle | null = null;
  /** `devia_spawn_agent` calls whose worker is still running. */
  /** `devia_assign_agents` cards waiting for the user, with the question each one asked. */
  private readonly pendingAssign = new Map<string, AssignQuestion>();
  /** S-77: calls drawn on both surfaces, and the ones already answered by one of them. */
  private readonly dualCalls = new Set<string>();
  private readonly dualAnswered = new Set<string>();
  /** Things that need the idle watchdog kept at bay: running workers and active `devia_wait`s. */
  private heartbeatHolds = 0;
  /** `devia_wait` calls still running (S-59): the absolute hour each one ends, and its own timer. */
  private readonly waits = new Map<string, { startedAt: number; deadline: number; timer: ReturnType<typeof setTimeout> }>();
  /** Waits already answered: a late "cancel" from the card must reach neither the rendezvous nor the agent. */
  private readonly finishedWaits = new Set<string>();
  private workerHeartbeat: ReturnType<typeof setInterval> | null = null;
  private ended = false;

  constructor(private readonly ctx: RunInteractionContext) {
    this.registerUiToolHandlers();
  }

  /** The spawned agent — target of native answers and of the kill timer. */
  attach(handle: AgentProcessHandle): void {
    this.handle = handle;
  }

  /** Start polling the rendezvous — only when the run was given `devia-ui`. */
  start(): void {
    if (this.ctx.advertised.length === 0) return;
    this.poller = setInterval(() => this.pollRendezvous(), 100);
    (this.poller as { unref?: () => void }).unref?.();
  }

  /**
   * End of the run. Called BEFORE the rendezvous dir is removed and before
   * the outbox flush / `onProcessEnd`, so one last sweep still delivers a
   * fire-and-forget request (`devia_send_file`) written in the poller's final
   * 100 ms — its `file` event then reaches the relay ahead of `end`. Blocking
   * requests are left alone: nobody is left to read an answer.
   */
  stop(): void {
    this.ended = true;
    for (const wait of this.waits.values()) clearTimeout(wait.timer);
    this.waits.clear();
    this.heartbeatHolds = 0;
    this.stopWorkerHeartbeat();
    if (this.poller !== null) {
      clearInterval(this.poller);
      this.poller = null;
      this.pollRendezvous({ fireAndForgetOnly: true });
    }
    this.clearQuestionTimer();
  }

  /**
   * `devia_spawn_agent` (S-56): the main process runs the worker and writes the
   * report as the answer. Nobody clicks anything, so there is no card and NO
   * question timer — the worker has its own timeout — but the controller prints
   * nothing while it waits, so the idle watchdog is nudged until it is done.
   */
  private serveSpawnAgent(callId: string, input: unknown): void {
    const spawnWorker = this.ctx.spawnWorker;
    if (!spawnWorker || !this.firstSighting(callId)) return;
    const normalized = normalizeSpawnAgentInput(input);
    if (normalized === null) {
      writeUiAnswer(
        this.ctx.uiDir,
        callId,
        'The arguments were unusable. `role` must be "implementer" or "reviewer" and `taskId` a kanban task id such as T-12. Fix them and call the tool again, or continue without it.',
      );
      return;
    }
    this.audit('spawn_agent', callId, 'request');
    this.holdHeartbeat();
    const answer = (text: string, phase: string): void => {
      // The run may be over (and its rendezvous dir removed): writing now would resurrect the dir.
      if (this.ended) return;
      this.audit('spawn_agent', callId, phase);
      writeUiAnswer(this.ctx.uiDir, callId, text);
    };
    void spawnWorker(normalized)
      .then((text) => answer(text, 'answered'))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        answer(`The worker could not run: ${message}. Continue without it, or try again later.`, 'failed');
      })
      .finally(() => {
        this.releaseHeartbeat();
      });
  }

  /**
   * `devia_routines` (S-96): answered at once by the main process. No card, no timer:
   * the policy (project, limits, ownership) lives behind `ctx.routines`.
   */
  private serveRoutines(callId: string, input: unknown): void {
    const routines = this.ctx.routines;
    if (!routines || !this.firstSighting(callId)) return;
    this.audit('routines', callId, 'request');
    const usable = input !== null && typeof input === 'object' && !Array.isArray(input);
    const result = usable
      ? routines(input)
      : { text: 'The arguments were unusable: pass an object with an `op`. Fix them and call the tool again, or continue without it.', isError: true };
    if (this.ended) return;
    this.audit('routines', callId, result.isError === true ? 'refused' : 'answered');
    writeUiAnswer(this.ctx.uiDir, callId, result.text);
  }

  /**
   * `devia_wait` (S-59): the agent asks Devia to wait for it. No question timer (nobody has to
   * answer), the idle watchdog is nudged for as long as it lasts, and it is answered by the clock.
   * The end is an ABSOLUTE hour, also checked at every heartbeat tick, so a computer that slept
   * through the wait ends it on waking instead of stretching it.
   */
  private serveWait(callId: string, input: unknown): void {
    if (!this.firstSighting(callId)) return;
    const normalized = normalizeWaitInput(input);
    if (normalized === null) {
      writeUiAnswer(
        this.ctx.uiDir,
        callId,
        'The arguments were unusable. Pass `seconds` (a number) or `until` (an ISO-8601 time WITH a zone, e.g. 2026-12-21T18:00:00+01:00). Fix them and call the tool again, or continue without waiting.',
      );
      return;
    }
    this.audit('wait', callId, 'request');
    if (normalized.seconds === 0) {
      this.audit('wait', callId, 'answered:elapsed');
      writeUiAnswer(this.ctx.uiDir, callId, renderWaitResult({ waitedSeconds: 0, ended: 'elapsed' }));
      return;
    }
    const startedAt = Date.now();
    const timer = setTimeout(() => this.finishWait(callId, 'elapsed'), normalized.seconds * 1000);
    (timer as { unref?: () => void }).unref?.();
    this.waits.set(callId, { startedAt, deadline: startedAt + normalized.seconds * 1000, timer });
    this.holdHeartbeat();
    // The desktop draws a countdown with a "cancel" button; a chat has no card for it.
    if (!this.ctx.isRemote) this.ctx.handlers.onUiToolRequest?.(callId, 'wait', normalized, this.ctx.runId, true);
  }

  /** Ends one wait. Idempotent: the timer, the heartbeat tick and a cancel can race. */
  private finishWait(callId: string, ended: 'elapsed' | 'cancelled'): void {
    const wait = this.waits.get(callId);
    if (!wait) return;
    clearTimeout(wait.timer);
    this.waits.delete(callId);
    this.finishedWaits.add(callId);
    this.releaseHeartbeat();
    const waitedSeconds = Math.max(0, Math.round((Date.now() - wait.startedAt) / 1000));
    this.audit('wait', callId, `answered:${ended}`);
    // The run may be over (and its rendezvous dir removed): writing now would resurrect the dir.
    if (this.ended) return;
    writeUiAnswer(this.ctx.uiDir, callId, renderWaitResult({ waitedSeconds, ended }));
  }

  private sweepWaits(): void {
    const now = Date.now();
    for (const [callId, wait] of [...this.waits]) {
      if (now >= wait.deadline) this.finishWait(callId, 'elapsed');
    }
  }

  /**
   * `devia_review_dual` (S-69): the main process runs two independent reviewers
   * and writes their combined verdict as the answer. Like `spawn_agent` there is
   * no card and no question timer; the idle watchdog is nudged while it waits.
   */
  private serveReviewDual(callId: string, input: unknown): void {
    const reviewDual = this.ctx.reviewDual;
    if (!reviewDual || !this.firstSighting(callId)) return;
    const normalized = normalizeReviewDualInput(input);
    if (normalized === null) {
      writeUiAnswer(
        this.ctx.uiDir,
        callId,
        'The arguments were unusable. `taskId` must be a kanban task id such as T-12 and `baseSha`, if given, a commit hash of 7 to 40 hexadecimal characters. Fix them and call the tool again, or continue without it. The work is NOT reviewed.',
      );
      return;
    }
    this.audit('review_dual', callId, 'request');
    this.holdHeartbeat();
    const answer = (text: string, phase: string): void => {
      if (this.ended) return;
      this.audit('review_dual', callId, phase);
      writeUiAnswer(this.ctx.uiDir, callId, text);
    };
    void reviewDual(normalized)
      .then((text) => answer(text, 'answered'))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        answer(`The reviewers could not run: ${message}. The work is NOT reviewed: tell the user, do not treat it as approved.`, 'failed');
      })
      .finally(() => {
        this.releaseHeartbeat();
      });
  }

  /**
   * `devia_assign_agents` (S-56 T9): answered straight from the project's saved
   * choice when it already covers the roles, otherwise a card asks the user.
   */
  private serveAssignAgents(callId: string, input: unknown): void {
    const assign = this.ctx.assignAgents;
    if (!assign || !this.firstSighting(callId)) return;
    this.audit('assign_agents', callId, 'request');
    void assign
      .prepare(normalizeAssignAgentsInput(input))
      .then((prepared) => {
        if (this.ended) return;
        if (prepared.kind === 'cached') {
          this.audit('assign_agents', callId, 'answered:cached');
          writeUiAnswer(this.ctx.uiDir, callId, prepared.text);
          return;
        }
        // A remote run WITHOUT a relay that can ask has nobody to ask; with one, the card is
        // drawn on the desktop AND in the chat and the first answer wins (S-77). No kill timer
        // then: a phone user may take long, the MCP side bounds the agent's wait, and a late
        // reply still saves the choice while the run lives.
        const ask = this.ctx.isRemote && !this.fansOut() ? undefined : this.ctx.handlers.onUiToolRequest;
        if (!ask && !this.fansOut()) {
          writeUiAnswer(this.ctx.uiDir, callId, 'The user cannot be asked here. Continue the plan without splitting roles: every role stays with the main agent.');
          return;
        }
        this.pendingAssign.set(callId, prepared.question);
        this.pendingUiCalls.set(callId, 'assign_agents');
        this.fanOutCard(callId, 'assign_agents', buildAssignCard(prepared.question, prepared.mainAgentId), {
          question: prepared.question,
          mainAgentId: prepared.mainAgentId,
        });
        if (!this.dualCalls.has(callId)) this.armTimer('devia_assign_agents', () => this.audit('assign_agents', callId, 'timeout'));
        ask?.(
          callId,
          'assign_agents',
          { roles: prepared.question.roles, options: prepared.question.options, mainAgentId: prepared.mainAgentId },
          this.ctx.runId,
          true,
        );
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        if (!this.ended) {
          writeUiAnswer(this.ctx.uiDir, callId, `The assignment could not be prepared: ${message}. Continue the plan without splitting roles.`);
        }
      });
  }

  /** Writes the text a promise resolves to as the call's answer, unless the run is over. */
  private writeWhenDone(callId: string, text: Promise<string>, failure: string): void {
    void text
      .then((answer) => {
        if (!this.ended) writeUiAnswer(this.ctx.uiDir, callId, answer);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        if (!this.ended) writeUiAnswer(this.ctx.uiDir, callId, `${failure}: ${message}. Continue without it.`);
      });
  }

  private holdHeartbeat(): void {
    this.heartbeatHolds += 1;
    this.startWorkerHeartbeat();
  }

  private releaseHeartbeat(): void {
    this.heartbeatHolds = Math.max(0, this.heartbeatHolds - 1);
    if (this.heartbeatHolds === 0) this.stopWorkerHeartbeat();
  }

  private startWorkerHeartbeat(): void {
    if (this.workerHeartbeat !== null) return;
    const every = this.ctx.workerHeartbeatMs ?? 30_000;
    this.handle?.keepAlive?.();
    this.workerHeartbeat = setInterval(() => {
      this.handle?.keepAlive?.();
      this.sweepWaits();
    }, every);
    (this.workerHeartbeat as { unref?: () => void }).unref?.();
  }

  private stopWorkerHeartbeat(): void {
    if (this.workerHeartbeat === null) return;
    clearInterval(this.workerHeartbeat);
    this.workerHeartbeat = null;
  }

  clearQuestionTimer(): void {
    if (this.questionTimer !== null) {
      clearTimeout(this.questionTimer);
      this.questionTimer = null;
    }
  }

  /**
   * First sighting of a tool call. Claude can report the same `tool_use`
   * through both the SDK stream and its final wrapper; the id is the
   * idempotency key, so callers count / audit it once.
   */
  firstSighting(toolUseId: string): boolean {
    if (this.seen.has(toolUseId)) return false;
    this.seen.add(toolUseId);
    return true;
  }

  /** An agent's own built-in picker (`AskUserQuestion`), seen on its stream. */
  surfaceBuiltInQuestion(toolUseId: string, input: unknown): void {
    if (!this.ctx.handlers.onQuestionAsk) return;
    this.seen.delete(toolUseId);
    this.surfaceAskUserQuestion(toolUseId, input);
  }

  /**
   * A dialog the agent raised through its OWN channel (pi extension UI, ACP
   * permission), already in Devia's terms. Drawn with the same cards as the
   * `devia-ui` tools; false when nothing can draw it, so the session applies
   * its headless default instead of hanging.
   */
  surfaceAgentUiRequest(req: AgentUiRequest): boolean {
    const { handlers } = this.ctx;
    if (req.purpose === 'permission') {
      if (!handlers.onQuestionAsk) return false;
      this.nativeUiRequests.set(req.callId, req);
      this.surfaceAskUserQuestion(
        req.callId,
        { question: req.title, options: (req.options ?? []).map((o) => ({ label: o.label })) },
        'permission',
      );
      return true;
    }
    if (req.kind === 'confirm' && handlers.onUiToolRequest) {
      const action = req.message ? `${req.title}\n\n${req.message}` : req.title;
      // S-25 F2.4: an action the user already chose to always allow.
      if (this.ctx.isConfirmationGranted?.(this.ctx.projectCheckout, action)) {
        this.handle?.answer(req.callId, { kind: 'confirm', confirmed: true });
        return true;
      }
      this.nativeUiRequests.set(req.callId, req);
      this.pendingConfirmActions.set(req.callId, action);
      this.audit('confirm', req.callId, 'request');
      handlers.onUiToolRequest(req.callId, 'confirm', { action }, this.ctx.runId, true);
      return true;
    }
    if (!handlers.onQuestionAsk) return false;
    this.nativeUiRequests.set(req.callId, req);
    this.armTimer(`agent dialog ${req.callId}`, () => this.nativeUiRequests.delete(req.callId));
    const options = (req.options ?? []).map((o) => ({ label: o.label, ...(o.description !== undefined && { description: o.description }) }));
    if (options.length > 0) handlers.onQuestionAsk(req.callId, req.title, this.ctx.runId, options);
    else handlers.onQuestionAsk(req.callId, req.title, this.ctx.runId);
    return true;
  }

  /** Whether this card also lives in the chat, so no kill timer may be armed for it (S-77). */
  private fansOut(): boolean {
    // A Telegram-started run always has the chat; a desktop run only while the relay is connected.
    return (this.ctx.fanOut === true || this.ctx.isRemote) && this.ctx.handlers.onRemoteAsk !== undefined;
  }

  /** Publish a desktop card to the chat too; the first answer wins. */
  private fanOutCard(
    callId: string,
    tool: UiToolName,
    card: RemoteCard,
    assign?: { question: AssignQuestion; mainAgentId: string },
  ): void {
    if (!this.fansOut()) return;
    this.dualCalls.add(callId);
    this.ctx.handlers.onRemoteAsk?.(callId, tool, card, this.ctx.runId, assign);
  }

  /** The renderer's answer to ANY card, as the string the IPC carries. */
  answer(toolUseId: string, content: string, source: AnswerSource = 'desktop'): void {
    // S-59: the card of a `devia_wait` only ever says "cancel". Once the wait is over, a late click is dropped.
    if (this.waits.has(toolUseId)) {
      this.finishWait(toolUseId, 'cancelled');
      return;
    }
    if (this.finishedWaits.has(toolUseId)) return;
    // S-77: a card on both surfaces takes the FIRST answer only. The second one
    // must reach neither the rendezvous nor the agent's stdin.
    if (this.dualCalls.has(toolUseId)) {
      if (this.dualAnswered.has(toolUseId)) return;
      this.dualAnswered.add(toolUseId);
      this.ctx.handlers.onCardAnswered?.(toolUseId, this.ctx.runId, source, content);
    }
    this.clearQuestionTimer();
    // A dialog the agent raised natively: back through its own channel.
    const native = this.nativeUiRequests.get(toolUseId);
    if (native) {
      this.nativeUiRequests.delete(toolUseId);
      const action = this.pendingConfirmActions.get(toolUseId);
      this.pendingConfirmActions.delete(toolUseId);
      if (native.kind === 'confirm' && action && classifyUiDecision('confirm', content) === 'always') {
        this.ctx.grantConfirmation?.(this.ctx.projectCheckout, action, this.ctx.agentId);
      }
      this.handle?.answer(toolUseId, toAgentAnswer(native, content));
      return;
    }
    const assignQuestion = this.pendingAssign.get(toolUseId);
    if (assignQuestion && this.ctx.assignAgents) {
      this.pendingAssign.delete(toolUseId);
      this.pendingUiCalls.delete(toolUseId);
      this.audit('assign_agents', toolUseId, 'answered');
      this.writeWhenDone(toolUseId, this.ctx.assignAgents.finish(assignQuestion, content), 'The assignment could not be saved');
      return;
    }
    const prompts = this.askUserQuestionPrompts.get(toolUseId);
    const pendingTool = this.pendingUiCalls.get(toolUseId);
    if (prompts || pendingTool) {
      const tool = pendingTool ?? 'ask_user';
      const decision = classifyUiDecision(tool, content);
      this.audit(tool, toolUseId, decision ? `answered:${decision}` : 'answered');
      if (decision === 'always') {
        const action = this.pendingConfirmActions.get(toolUseId);
        if (action) this.ctx.grantConfirmation?.(this.ctx.projectCheckout, action, this.ctx.agentId);
      }
      this.askUserQuestionPrompts.delete(toolUseId);
      this.pendingUiCalls.delete(toolUseId);
      this.pendingConfirmActions.delete(toolUseId);
      writeUiAnswer(this.ctx.uiDir, toolUseId, content);
      return;
    }
    // An agent's own built-in picker, answered on its stdin (Claude's legacy
    // AskUserQuestion over stream-json).
    this.handle?.answer(toolUseId, { kind: 'text', text: content });
  }

  // ── internals ─────────────────────────────────────────────────────────────

  /**
   * S-25 F1.5: every UI-tool call is auditable — the agent is asking the user
   * to approve plans, confirm destructive commands, pick files. Metadata only,
   * never the payload (it can carry host paths or file contents).
   */
  private audit(tool: UiToolName, callId: string, phase: string): void {
    this.ctx.auditLog?.append({
      ts: Date.now(),
      agentId: this.ctx.agentId,
      project: this.ctx.projectName,
      tool: uiToolPublicName(tool),
      runId: this.ctx.runId,
      mode: this.ctx.mode,
      summary: `${phase} ${callId}`,
    });
  }

  private auditFileRejected(reason: string): void {
    auditSendFile(
      this.ctx.auditLog,
      { agentId: this.ctx.agentId, project: this.ctx.projectName, runId: this.ctx.runId, mode: this.ctx.mode },
      `rejected:${reason}`,
    );
  }

  /**
   * A `devia_send_file` request the main process refused on revalidation (the
   * file changed since the server's check, the per-run limit, a hand-written
   * request…). The agent was already told "queued", so the chat must learn it
   * did not go out: published as `file_rejected`, name + reason only.
   */
  private reportToolFileRejected(request: NormalizedSendFile, reason: string): void {
    const name = path.basename(request.path.trim()) || request.path;
    this.ctx.handlers.onRunFileRejected?.({ name, reason, source: 'tool' }, this.ctx.runId);
  }

  /**
   * REV-TS-CLI-05-01: a blocking card left unanswered would hold the project
   * busy forever, so the run is killed after the timeout. One timer: a new
   * card re-arms it, an answer or a final turn end clears it.
   */
  private armTimer(label: string, onTimeout: () => void = () => undefined): void {
    this.clearQuestionTimer();
    this.questionTimer = setTimeout(() => {
      this.questionTimer = null;
      onTimeout();
      console.warn(
        `[devia] ${label} timeout: killing ${this.ctx.agentId} after ${this.ctx.timeoutMs / 1000}s with no answer (cwd: ${this.ctx.cwd})`,
      );
      this.handle?.kill('question_timeout');
    }, this.ctx.timeoutMs);
  }

  private surfaceAskUserQuestion(
    toolUseId: string,
    input: unknown,
    kind: 'question' | 'permission' = 'question',
    viaUiTool = false,
  ): void {
    const { handlers } = this.ctx;
    if (!handlers.onQuestionAsk) return;
    if (this.seen.has(toolUseId)) return;
    this.seen.add(toolUseId);

    // S-76/S-77: `devia_ask_user` on a remote run reaches the chat as buttons AND is
    // drawn on the desktop; the first answer wins and no kill timer is armed. Without a
    // relay that can ask, a remote run is told to ask in plain text.
    if (this.ctx.isRemote && viaUiTool && kind === 'question' && !handlers.onRemoteAsk) {
      writeUiAnswer(this.ctx.uiDir, toolUseId, REMOTE_QUESTION_UNAVAILABLE_ANSWER);
      return;
    }

    const normalized = normalizeAskUserQuestionInput(input);
    // A remote (Telegram) user cannot click a card: answer with a canned
    // result telling the agent to re-ask in plain text, instead of a card the
    // timeout would resolve by killing the run. Permission requests are left
    // alone (approving or denying blindly would be unsafe). A remote run gets
    // no `devia_ask_user`, so only an agent's OWN picker can reach here.
    if (this.ctx.isRemote && kind === 'question' && !viaUiTool) {
      this.handle?.answer(toolUseId, { kind: 'text', text: REMOTE_QUESTION_UNAVAILABLE_ANSWER });
      return;
    }
    this.audit('ask_user', toolUseId, 'request');
    this.askUserQuestionPrompts.set(toolUseId, normalized.questions);
    handlers.onQuestionAsk(toolUseId, normalized.question, this.ctx.runId, normalized.options, normalized.questions);
    if (viaUiTool && kind === 'question') this.fanOutCard(toolUseId, 'ask_user', buildAskUserCard(input));
    // A card that also waits in the chat is not killed after 5 minutes: the user may be on the road.
    if (!this.dualCalls.has(toolUseId)) this.armTimer('AskUserQuestion', () => this.audit('ask_user', toolUseId, 'timeout'));
  }

  /**
   * S-25: one handler per UI tool. The poller multiplexes on the request's
   * `tool`, so adding a tool is adding an entry here — not another poller,
   * certainly not another MCP server.
   */
  private registerUiToolHandlers(): void {
    const { handlers } = this.ctx;
    if (handlers.onQuestionAsk) {
      this.uiToolHandlers.ask_user = (callId, input): void => this.surfaceAskUserQuestion(callId, input, 'question', true);
    }
    // Served by the main process itself: no card, so it needs no renderer handler.
    if (this.ctx.spawnWorker && this.ctx.advertised.includes('spawn_agent')) {
      this.uiToolHandlers.spawn_agent = (callId, input): void => this.serveSpawnAgent(callId, input);
    }
    if (this.ctx.reviewDual && this.ctx.advertised.includes('review_dual')) {
      this.uiToolHandlers.review_dual = (callId, input): void => this.serveReviewDual(callId, input);
    }
    if (this.ctx.routines && this.ctx.advertised.includes('routines')) {
      this.uiToolHandlers.routines = (callId, input): void => this.serveRoutines(callId, input);
    }
    if (this.ctx.assignAgents && this.ctx.advertised.includes('assign_agents')) {
      this.uiToolHandlers.assign_agents = (callId, input): void => this.serveAssignAgents(callId, input);
    }
    if (this.ctx.advertised.includes('wait')) {
      this.uiToolHandlers.wait = (callId, input): void => this.serveWait(callId, input);
    }
    if (!handlers.onUiToolRequest) return;
    for (const tool of this.ctx.advertised) {
      if (tool === 'ask_user' || tool === 'assign_agents' || isServerHandledUiTool(tool)) continue;
      this.uiToolHandlers[tool] = (callId, input): void => {
        // A blocking request stays on disk until the server reads its answer,
        // so the poller sees it on many ticks (S-28 T-333).
        if (!this.firstSighting(callId)) return;
        const normalized = normalizeUiToolInput(tool, input);
        if (normalized === null) {
          writeUiAnswer(this.ctx.uiDir, callId, 'The arguments were unusable. Fix them and call the tool again, or continue without it.');
          return;
        }
        const blocking = isBlockingUiTool(tool);
        let forwarded: unknown = normalized;
        if (tool === 'send_file') {
          // Never trust the request file: revalidate in main (S-32). The gate
          // audits the outcome; a refused file goes nowhere.
          const request = normalized as NormalizedSendFile;
          const admission = this.ctx.files?.admit(request, 'tool');
          if (!admission) this.auditFileRejected('not_offered');
          if (!admission?.ok) {
            this.reportToolFileRejected(request, admission?.reason ?? 'not_offered');
            return;
          }
          forwarded = admission.file;
        }
        if (tool === 'confirm') {
          const action = (normalized as { action?: string }).action ?? '';
          // S-25 F2.4: an action the user already chose to always allow is
          // answered without a card, audited as `auto`.
          if (this.ctx.isConfirmationGranted?.(this.ctx.projectCheckout, action)) {
            this.audit(tool, callId, 'answered:auto');
            writeUiAnswer(this.ctx.uiDir, callId, renderConfirmResult({ decision: 'always' }));
            return;
          }
          if (action) this.pendingConfirmActions.set(callId, action);
        }
        this.audit(tool, callId, 'request');
        if (tool === 'confirm') {
          this.fanOutCard(callId, 'confirm', buildConfirmCard(normalized as ConfirmInput, this.ctx.grantConfirmation !== undefined));
        }
        if (tool === 'plan_approve') {
          // S-83: the plan also reaches the chat; the decision's side effects (mode, follow-up) stay with the desktop.
          this.fanOutCard(callId, 'plan_approve', buildPlanCard(normalized as PlanApproveInput));
        }
        if (tool === 'request_review') {
          this.fanOutCard(callId, 'request_review', buildReviewCard(normalized as RequestReviewInput));
        }
        if (blocking) {
          this.pendingUiCalls.set(callId, tool);
          if (!this.dualCalls.has(callId)) this.armTimer(`devia_${tool}`, () => this.audit(tool, callId, 'timeout'));
        }
        handlers.onUiToolRequest?.(callId, tool, forwarded, this.ctx.runId, blocking);
      };
    }
  }

  private pollRendezvous(opts: { fireAndForgetOnly?: boolean } = {}): void {
    let entries: string[];
    try {
      entries = fs.readdirSync(this.ctx.uiDir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!isRequestFileName(entry)) continue;
      const request = readUiRequest(path.join(this.ctx.uiDir, entry));
      if (!request) continue;
      if (opts.fireAndForgetOnly && request.expectsAnswer) continue;
      const handler = this.uiToolHandlers[request.tool];
      if (handler) {
        handler(request.callId, request.toolInput);
        // Fire-and-forget: nothing else will ever clear it; sweep it now or
        // the poller re-emits it every 100 ms for the rest of the run.
        if (!request.expectsAnswer) removeUiCall(this.ctx.uiDir, request.callId);
        continue;
      }
      // Advertised-but-unhandled should be impossible; answer rather than let
      // a blocking call hang until the kill timeout.
      if (request.expectsAnswer && this.firstSighting(request.callId)) {
        writeUiAnswer(this.ctx.uiDir, request.callId, 'This tool is not available in this Devia build. Continue without it.');
      } else if (!request.expectsAnswer) {
        // A send request for a run that was never offered the tool was
        // written by hand: worth a trace.
        if (request.tool === 'send_file' && this.firstSighting(request.callId)) this.auditFileRejected('not_offered');
        removeUiCall(this.ctx.uiDir, request.callId);
      }
    }
  }
}

/** The renderer's answer string, in the terms of the dialog the agent raised. */
export function toAgentAnswer(req: AgentUiRequest, content: string): AgentAnswer {
  // An ACP permission answer is the chosen option label, verbatim.
  if (req.purpose === 'permission') return { kind: 'select', value: content };
  if (req.kind === 'confirm') {
    return { kind: 'confirm', confirmed: content === 'yes' || content === 'always' || content.includes('CONFIRMED') };
  }
  if (content === 'cancelled' || content === 'canceled' || content.toLowerCase().includes('cancel')) {
    return { kind: 'cancel' };
  }
  return req.kind === 'select' ? { kind: 'select', value: content } : { kind: 'text', text: content };
}
