import type { CheckpointBoundary } from '../../shared/domain/checkpoint';
import type { GuardAction } from '../../shared/domain/guards';
import type { UserFacingError } from '../../shared/domain/user-facing-error';
import type { RunId } from '../../shared/domain/agent';
import type { CancelReason } from '../../shared/domain/agent-event';
import type { SendInstructionResult } from '../../shared/domain/queue';
import type { RunMode } from '../../shared/domain/run-capabilities';
import type { AssignQuestion, WorkerRun } from '../../shared/domain/cross-agent';
import type { RemoteCard } from '../../shared/domain/remote-card';
import type { UiToolName } from '../../shared/domain/ui-tools';

/**
 * In-process bridge between the claude-runner and other main-process consumers
 * that need to drive runs and observe their output without importing the
 * runner's internals (E-DSK-14).
 *
 * The renderer talks to the runner through IPC; the Telegram controller can't.
 * Instead the runner binds its queue-aware "submit instruction" entry point and
 * republishes every run lifecycle event here, so the remote-control feature can
 * launch instructions exactly like the UI does (same queue + same renderer
 * mirror) and stream the agent's reply back to the chat.
 */
export type RunOrigin = 'renderer' | 'remote';

export interface RunSubmitOptions {
  /** Where the instruction came from. `remote` makes the runner emit a
   *  `queue:dispatched` so the renderer shows the user bubble it didn't type. */
  origin?: RunOrigin;
  mode?: RunMode;
  /** S-56: run under this identity instead of the project's own, so a worker's
   *  events, queue and registry entry never mix with the controller's. */
  runKey?: string;
  /** S-56: session id the run is seeded with (it fixes the worktree path). */
  sessionId?: string;
  /** S-56: run inside the session's own worktree. */
  isolate?: boolean;
  /** S-56: run with this agent instead of the effective one. */
  agentIdOverride?: string;
}

export type RunSubmitFn = (
  project: string,
  text: string,
  opts?: RunSubmitOptions,
) => SendInstructionResult;

export interface RunStartEvent {
  type: 'start';
  project: string;
  runId?: RunId;
  agentId?: string;
  /** The instruction text that started the run. Carried so a remote observer
   *  (the Telegram desktop→chat mirror) can show the user prompt. */
  text?: string;
}
export interface RunOutputEvent {
  type: 'output';
  project: string;
  runId?: RunId;
  /** A Claude-stream-json line (translated for non-Claude adapters). */
  line: string;
}
export interface RunEndEvent {
  type: 'end';
  project: string;
  runId?: RunId;
  code: number | null;
  error?: string;
  /**
   * Structured cause of a cancellation, when the run was cancelled: `user`
   * (Stop / `/stop`), `idle`, `question_timeout`, `guard`. Lets a relay tell a real
   * user stop apart from a failure without parsing `error`.
   */
  cancelReason?: CancelReason;
  /** S-54: what happened, why and what to do; `error` stays the raw agent text. */
  userError?: UserFacingError;
}
/** Where an outbound file came from: the `devia_send_file` tool or the outbox. */
export type RunFileSource = 'tool' | 'outbox';

/**
 * The stat identity (`dev` + `ino`) of the file the guard validated. The
 * uploader opens `path` with `O_NOFOLLOW`, `fstat`s the descriptor and refuses
 * to send when `dev`/`ino`/`size` differ or `nlink > 1`: the path may have
 * been swapped (symlink, rename, hard link) between admission and upload.
 */
export interface RunFileIdentity {
  dev: number;
  ino: number;
}

/**
 * A file the main process already REVALIDATED for this run (S-32) — see
 * `RunFileGate` / `revalidateOutboundFile`. `path` is the real path to upload.
 */
export interface RunFile {
  path: string;
  name: string;
  /** Size the guard validated (the uploader re-checks it against `fstat`). */
  size: number;
  mime: string;
  kind: 'photo' | 'video' | 'audio' | 'document';
  caption?: string;
  source: RunFileSource;
  /**
   * Identity captured at admission. For `outbox` files it was taken on the
   * ORIGINAL path inside `outbox/`; the archive move is a rename, which keeps
   * the inode, so it still describes the archived `path` (a cross-device copy
   * is re-bound by `rebindArchivedRunFile`). Optional for older producers;
   * the gate always sets it.
   */
  identity?: RunFileIdentity;
}

/** A run asked to deliver a file to the remote chat (S-32). */
export interface RunFileEvent {
  type: 'file';
  project: string;
  runId?: RunId;
  file: RunFile;
}
/**
 * An outbox file the run produced but that may NOT leave through the relay
 * (secret, over the size cap, per-run limit…). The file itself stays archived
 * locally; the chat only learns its name so it can say "couldn't send X".
 */
export interface RunFileRejectedEvent {
  type: 'file_rejected';
  project: string;
  runId?: RunId;
  name: string;
  reason: string;
  source: RunFileSource;
}
/**
 * S-76: the agent of a REMOTE run raised a blocking card (`ask_user`, `confirm`,
 * `assign_agents`). The relay draws `card` as buttons; the user's answer goes
 * back through {@link RunGateway.answerTool}. `assign` is set only for
 * `assign_agents` (S-56 T12) so a relay without buttons can ask it as text.
 */
export interface RunAskEvent {
  type: 'ask';
  project: string;
  runId?: RunId;
  callId: string;
  tool: UiToolName;
  card: RemoteCard;
  assign?: { question: AssignQuestion; mainAgentId: string };
}

/**
 * S-77: a card that lives on the desktop AND in the chat was answered by `by`.
 * The relay closes its copy when the desktop answered; the renderer closes its
 * own when the chat did.
 */
export interface RunAnsweredEvent {
  type: 'answered';
  project: string;
  runId?: RunId;
  callId: string;
  by: 'desktop' | 'remote';
}

/** S-56 T12: a cross-agent worker of `project`'s controller changed state. */
export interface RunWorkerEvent {
  type: 'worker';
  project: string;
  worker: WorkerRun;
}

/** S-70: Devia suggests a clean cut after a task or a spec closed. Carries no brief. */
export interface RunCheckpointEvent {
  type: 'checkpoint';
  /** The base project name, like the other project-keyed events. */
  project: string;
  checkpointId: string;
  boundary: CheckpointBoundary;
  contextPercent: number | null;
  specId: string;
  taskId?: string;
}

/** S-71: a guard matched a tool call. Carries ids only, never the command or the path. */
export interface RunGuardEvent {
  type: 'guard';
  project: string;
  runId?: RunId;
  ruleId: string;
  action: GuardAction;
  description: string;
  agentId: string;
  tool: string;
}

export type RunGatewayEvent =
  | RunStartEvent
  | RunOutputEvent
  | RunEndEvent
  | RunFileEvent
  | RunFileRejectedEvent
  | RunAskEvent
  | RunAnsweredEvent
  | RunWorkerEvent
  | RunCheckpointEvent
  | RunGuardEvent;

export type RunGatewayListener = (event: RunGatewayEvent) => void;

export class RunGateway {
  private submitFn: RunSubmitFn | null = null;
  private stopFn: ((project: string) => boolean) | null = null;
  private resetFn: ((project: string) => boolean) | null = null;
  private toolResultFn: ((project: string, callId: string, answer: string) => void) | null = null;
  private readonly listeners = new Set<RunGatewayListener>();

  /** Called once by the runner's IPC adapter at registration time. */
  bindSubmit(fn: RunSubmitFn): void {
    this.submitFn = fn;
  }
  bindStop(fn: (project: string) => boolean): void {
    this.stopFn = fn;
  }
  bindResetSession(fn: (project: string) => boolean): void {
    this.resetFn = fn;
  }
  bindToolResult(fn: (project: string, callId: string, answer: string) => void): void {
    this.toolResultFn = fn;
  }

  /** Submit an instruction through the runner's queue-aware path. */
  submit(project: string, text: string, opts?: RunSubmitOptions): SendInstructionResult {
    if (!this.submitFn) throw new Error('RunGateway: submit not bound yet');
    return this.submitFn(project, text, opts);
  }

  /** Cancel the active run for a project. Returns false if not bound. */
  stop(project: string): boolean {
    return this.stopFn ? this.stopFn(project) : false;
  }

  /** Reset the agent session for a project (next run starts fresh). */
  resetSession(project: string): boolean {
    return this.resetFn ? this.resetFn(project) : false;
  }

  /** Answer a blocked `devia-ui` tool call (e.g. the assignment question). False when not bound. */
  answerTool(project: string, callId: string, answer: string): boolean {
    if (!this.toolResultFn) return false;
    this.toolResultFn(project, callId, answer);
    return true;
  }

  /** Subscribe to run lifecycle events. Returns an unsubscribe function. */
  subscribe(listener: RunGatewayListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Republish a run event. A throwing listener never breaks the run. */
  publish(event: RunGatewayEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* a remote observer must never break the run pipeline */
      }
    }
  }
}
