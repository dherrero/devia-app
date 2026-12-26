// What a run reports to its caller and the ports it calls back into.
import type { AnswerSource } from '../domain/ports';
import type { OutboxFile } from '../../../../shared/domain/attachment';
import type { CancelReason, ErrorClassification } from '../../../../shared/domain/agent-event';
import type { QuestionOption, QuestionPrompt } from '../../../../shared/contracts/events';
import type { ClassifiedError } from '../../../../shared/domain/cli-errors';
import type { UserFacingError } from '../../../../shared/domain/user-facing-error';
import type { RunId } from '../../../../shared/domain/agent';
import type { RunMode } from '../../../../shared/domain/run-capabilities';
import type { UiToolName, AssignAgentsInput } from '../../../../shared/domain/ui-tools';
import type { AssignQuestion } from '../../../../shared/domain/cross-agent';
import type { RemoteCard } from '../../../../shared/domain/remote-card';
import type { RunFile, RunFileSource } from '../../../shared/run-gateway';

export interface RunInstructionHandlers {
  /**
   * Called as soon as the use case mints the runId and resolves all pre-flight
   * checks. The `runId` is forwarded to the renderer on every subsequent event
   * so concurrent or rapid stop/start cycles never interleave on the wrong
   * assistant message.
   */
  onProcessStart(payload: { runId: RunId; agentId: string }): void;
  onClaudeOutput(line: string, runId: RunId): void;
  onProcessEnd(payload: {
    runId?: RunId;
    code: number | null;
    error?: string;
    classification?: ErrorClassification;
    signal?: string;
    /** REV-AGENT-CORE-011: structured cancellation cause when set. */
    cancelReason?: CancelReason;
    /** E-DSK-09 #262 — recovery-action taxonomy forwarded onto `process:end`. */
    classifiedError?: ClassifiedError;
    /** S-54 — what to show the user; `error` keeps the raw agent text. */
    userError?: UserFacingError;
  }): void;
  onOutboxFile(file: OutboxFile): void;
  /**
   * The run ended because the account's usage limit was hit. Fires right before
   * `onProcessEnd`. `resetsAt` (epoch ms) is set when the agent said when it can
   * continue. Optional — callers that do not resume sessions omit it.
   */
  onRateLimited?(payload: { runId: RunId; agentId: string; resetsAt?: number }): void;
  /**
   * S-32: an outbox file this run may deliver to the remote chat, already
   * revalidated by the run's `RunFileGate`. Fired BEFORE `onProcessEnd` so the
   * relay has it when the run's `end` arrives. Optional: no relay, no publish.
   */
  onRunFile?(file: RunFile, runId: RunId): void;
  /**
   * S-32: a file that may not leave (name + reason only): an outbox file that
   * was archived but refused, or a `devia_send_file` request the main process
   * refused on revalidation (`source: 'tool'`).
   */
  onRunFileRejected?(rejection: { name: string; reason: string; source: RunFileSource }, runId: RunId): void;
  /**
   * Called when Claude emits an `AskUserQuestion` tool_use. The IPC layer
   * should forward this to the renderer as a `question:ask` event so the
   * user can type their reply. Optional — callers that do not support the
   * multi-turn protocol omit it and the question is silently dropped.
   */
  onQuestionAsk?(
    toolUseId: string,
    question: string,
    runId: RunId,
    options?: QuestionOption[],
    questions?: QuestionPrompt[],
  ): void;
  /**
   * Called when the agent invokes a `devia-ui` tool other than the question
   * card (S-25). The IPC layer forwards it to the renderer as a
   * `ui:tool-request` event. Optional — a caller that omits it gets no
   * interface tools, and the run's advertised set is narrowed accordingly.
   */
  onUiToolRequest?(
    callId: string,
    tool: UiToolName,
    input: unknown,
    runId: RunId,
    expectsAnswer: boolean,
  ): void;
  /**
   * S-77: a card shown on both surfaces was answered by one of them; the other
   * must close its copy without answering.
   */
  onCardAnswered?(callId: string, runId: RunId, by: AnswerSource, answer: string): void;
  /**
   * S-76: a REMOTE run raised a blocking card (`ask_user`, `confirm`,
   * `assign_agents`) that nobody can click: the relay (Telegram) shows `card` as
   * buttons and answers back through the gateway. `assign` is only set for
   * `assign_agents`, so a relay without buttons can still ask it as text.
   */
  onRemoteAsk?(
    callId: string,
    tool: UiToolName,
    card: RemoteCard,
    runId: RunId,
    assign?: { question: AssignQuestion; mainAgentId: string },
  ): void;
  /**
   * Called when Claude emits a `tool_result` for a file-editing tool
   * (Edit, Write, MultiEdit). Used by the IPC layer to trigger a non-blocking
   * git diff snapshot. Optional — callers that do not support TS-CLI-10 omit it.
   */
  onFileToolResult?(toolUseId: string, cwd: string, runId: RunId): void;
}

/** A request to run one cross-agent worker, as `devia_spawn_agent` makes it (S-56). */
export interface SpawnWorkerCall {
  /** The BASE project (memory and kanban identity). */
  project: string;
  /** The controller's run identity. */
  parentKey: string;
  /** The controller's run id: the per-turn cap counts per turn. */
  turnId: string;
  role: 'implementer' | 'reviewer';
  taskId: string;
  mode: RunMode;
  /** Where the controller works: the worker starts from its HEAD. */
  controllerCwd: string;
}

/** A request for the two independent reviewers of `devia_review_dual` (S-69). */
export interface ReviewDualCall {
  project: string;
  parentKey: string;
  turnId: string;
  taskId: string;
  mode: RunMode;
  controllerCwd: string;
  /** The controller's own agent: the reviewers prefer other ones. */
  controllerAgent: string;
  baseSha?: string;
}

/** S-96: what `devia_routines` calls; `ctx` is fixed by the runner (project and run key of this run). */
export type RoutinesToolPort = (
  call: unknown,
  ctx: { project: string; runKey: string },
) => { text: string; isError?: boolean };

/** S-56 T9: the per-project "which agent runs which role" question, as `execute()` sees it. */
export interface AssignAgentsPort {
  prepare(
    project: string,
    input: import('../../../../shared/domain/ui-tools').AssignAgentsInput,
  ): Promise<
    | { kind: 'cached'; text: string }
    | { kind: 'ask'; question: import('../../../../shared/domain/cross-agent').AssignQuestion; mainAgentId: string }
  >;
  finish(
    project: string,
    question: import('../../../../shared/domain/cross-agent').AssignQuestion,
    answerText: string,
  ): Promise<string>;
}
