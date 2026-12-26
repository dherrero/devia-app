import type { UserFacingError } from '../../../../shared/domain/user-facing-error';
/**
 * Telegram command router (E-DSK-14 Fase C).
 *
 * Maps an authorised inbound message to an action:
 *   - `/help` | `/start`  → command help
 *   - free text           → run as an instruction in the active project,
 *                           mirrored in the app (the runner emits the user
 *                           bubble + process events) and with the agent's
 *                           reply streamed back to the chat on completion.
 *   - other `/commands`   → reserved for Fase D (project/agent commands).
 *
 * Run output is forwarded by a per-project {@link RunForwarder} that listens to
 * the {@link RunGateway} and replies once the run ends (plus a heartbeat while
 * it works), so the chat shows the agent's answer — not raw stream lines.
 */
import type { ConfigRepository } from '../../../shared/ports';
import type { RunId } from '../../../../shared/domain/agent';
import { reconcileMode } from '../../../../shared/domain/auto-mode';
import { parseRoutineRunKey } from '../../../../shared/domain/routine';
import type { RunEndEvent, RunGateway, RunGatewayEvent } from '../../../shared/run-gateway';
import type { AttachmentPayload } from '../../../../shared/domain/attachment';
import type { GitInfo, GitSyncResult } from '../../../../shared/domain/git';
import type { SessionStats } from '../../../../shared/domain/session-stats';
import {
  parseAssignReply,
  readAssignChoices,
  renderAssignQuestionText,
  renderAssignRetryText,
  type AssignQuestion,
  type WorkerRun,
  type WorkerState,
} from '../../../../shared/domain/cross-agent';
import type { IncomingMessage, OutboundFile, RemoteMessageHandler } from './telegram-controller';
import type { ClaudeLoginPort } from '../../../shared/ports/claude-login.port';
import { PartialUploadError, describeError } from './telegram-controller';
import { MAX_MEDIA_GROUP } from '../infrastructure/telegram-client';
import { buildHelpText } from './commands';
import type { Translator } from '../../../shared/i18n/translator';
import type { Translate } from '../../../../shared/domain/language';
import { shouldOrphanOnEnd } from '../../../../shared/domain/orphan-card';
import { createCardResolver, type CardTransport, type IncomingCallback } from './card-resolver';
import { foldAssistantText } from './stream-text';
import { checkpointLine } from './checkpoint-line';
import { guardLine, guardRepeatLine } from './guard-line';
import { attachmentLabel, buildAttachmentInstruction } from './attachment-note';

/** Resolves the project Telegram instructions target. */
export interface ActiveProjectStore {
  /** Current target: an explicit `/use` override, else the app's last project. */
  get(): string | null;
  set(project: string | null): void;
}

/**
 * The active project is `config.lastProjectPath` — the SAME value the desktop
 * persists whenever the user selects a project (AppStateService.selectProject).
 * Reading and writing it here makes the active project fully bidirectional:
 * a `/use` from Telegram updates it (and the app switches), and selecting a
 * project in the app updates it (so the bot follows). No separate override.
 */
export class ConfigActiveProjectStore implements ActiveProjectStore {
  constructor(private readonly config: ConfigRepository) {}
  get(): string | null {
    return this.config.get().lastProjectPath || null;
  }
  set(project: string | null): void {
    this.config.set({ lastProjectPath: project ?? '' });
  }
}

/** Minimal project info the router needs for `/projects` and `/use`. */
export interface RemoteProjectInfo {
  path: string;
  name: string;
  /** True for a runnable project (has a tech marker); false for a plain
   *  container folder that only holds other projects. */
  runnable: boolean;
}

/** Cross-feature operations the router needs, wired in the composition root so
 *  the telegram feature stays decoupled from workspace/claude-runner. */
export interface RemoteCommandPorts {
  /** Immediate child folders of `subpath` (relative to the workspace root), or
   *  of the root when omitted — each flagged runnable or container. */
  listProjects(subpath?: string): Promise<RemoteProjectInfo[]> | RemoteProjectInfo[];
  /** Whether a relative path is a runnable project (vs a container folder). */
  isRunnable?(path: string): boolean;
  /** Persist a downloaded attachment to disk, returning its absolute path.
   *  Absent → attachments disabled (the feature stays decoupled). */
  saveAttachment?(payload: AttachmentPayload): string;
  isRunning(project: string): boolean;
  /** Short label of the agent/model that runs in `project` (S-53), or the default agent when none. */
  agentLabel(project?: string): string;
  /** Git branch + working-tree state of a project (relative path), for
   *  `/status`. Absent → git line omitted; `null` → not a git repo. Keeps the
   *  feature decoupled from the git inspector. */
  gitInfo?(project: string): GitInfo | null;
  /** Active-session stats rollup (context + cost) of a project, for `/status`
   *  (S-7). Absent or `null` → the context/cost lines are omitted. */
  sessionStats?(project: string): SessionStats | null;
  /** Switch the project to its default branch and `git pull --ff-only`, for
   *  `/sync`. Absent → /sync replies that the integration is unavailable.
   *  Mirrors the desktop footer sync button. */
  syncGit?(project: string): Promise<GitSyncResult>;
  /** Whether shell passthrough (/exec, !) is enabled (config gate, off by default). */
  allowShell(): boolean;
  /** Cross-agent workers of a project (S-56): list, cancel one, cancel all. Absent → the commands say so. */
  workers?: {
    list(project: string): WorkerRun[];
    cancel(workerId: string): boolean;
    cancelAll(project: string): number;
  };
  /** Run a shell command in the project directory. Absent → feature disabled. */
  runShell?(project: string, command: string): Promise<{ code: number | null; output: string; timedOut: boolean }>;
}

/** Run mode per session, shared with the desktop app. */
export interface RunModeAccess {
  get(project: string): RemoteRunMode;
  set(project: string, mode: RemoteRunMode, source: 'remote'): void;
}

/** Process-local fallback when no shared store is injected (tests). */
function createLocalRunModes(): RunModeAccess {
  const modes = new Map<string, RemoteRunMode>();
  return {
    get: (project) => modes.get(project) ?? 'plan',
    set: (project, mode) => void modes.set(project, mode),
  };
}

export interface CommandRouterDeps {
  gateway: RunGateway;
  translator: Translator;
  /** Shared run-mode store (the desktop reads and writes the same one). */
  runModes?: RunModeAccess;
  activeProject: ActiveProjectStore;
  ports: RemoteCommandPorts;
  /** Injectable clock (ms) for the heartbeat. */
  now?: () => number;
  /** Heartbeat period in ms while a run is in flight (default 2 min). */
  heartbeatMs?: number;
  /** Push an unsolicited message to the chat — used by the desktop → chat run
   *  mirror. Absent → mirroring disabled (the feature stays decoupled). */
  pushChat?: (text: string) => Promise<void>;
  /** Whether desktop-initiated runs are mirrored to the chat (config gate). */
  mirrorDesktop?: () => boolean;
  /** Notify that `/use` activated a (runnable) project, so the desktop app can
   *  switch to it and show it as active. */
  onActiveProjectChange?: (project: string) => void;
  /** Upload files to the chat for the desktop → chat mirror (S-32). Absent →
   *  a mirrored run's files are not forwarded. */
  pushChatFile?: (file: OutboundFile) => Promise<void>;
  pushChatFiles?: (files: readonly OutboundFile[]) => Promise<void>;
  /** Per-file delivery outcome, wired to the audit log (S-32). */
  onFileOutcome?: FileOutcomeFn;
  /** Draws a run's blocking cards as inline buttons (S-76). Absent → they are asked as numbered text. */
  cards?: CardTransport;
  /** S-81: a card whose run had ended was answered in the chat; the desktop closes its copy. */
  onOrphanAnswered?: (project: string, callId: string, answer: string) => void;
  /** Renews an expired Claude login from the chat (S-80). Absent → the error is only reported. */
  claudeLogin?: ClaudeLoginPort;
}

/** The router handles messages AND taps on the buttons it drew. */
export type CommandRouter = RemoteMessageHandler & {
  handleCallback(cb: IncomingCallback): Promise<void>;
};

type ReplyFn = (text: string) => Promise<void>;

/** Telegram's legacy Markdown reads `_` pairs as italics inside a URL; a backslash keeps them literal. */
const escapeMarkdown = (text: string): string => text.replace(/([_*`[])/g, '\\$1');

/** Where a forwarder uploads the run's files: the originating chat
 *  (`replyFile(s)`) or, for the desktop mirror, `pushFile(s)`. */
export interface FileSink {
  sendFile(file: OutboundFile): Promise<void>;
  sendFiles(files: readonly OutboundFile[]): Promise<void>;
}

export type FileOutcome = 'delivered' | `failed:${string}`;

export interface FileOutcomeContext {
  project: string;
  agentId?: string;
  runId?: RunId;
}

export type FileOutcomeFn = (ctx: FileOutcomeContext, file: OutboundFile, outcome: FileOutcome) => void;

interface ForwarderOptions {
  t: Translate;
  files?: FileSink;
  onFileOutcome?: FileOutcomeFn;
}

/** Split a run's files into Telegram-compatible uploads, in send order:
 *  photo/video albums, then documents, then audio. A batch of one is sent as a
 *  single file; anything larger is an album of at most `MAX_MEDIA_GROUP`.
 *  No photo is over Telegram's 10 MB photo cap here: the gate
 *  (`revalidateOutboundFile`, used by both the tool and the outbox) downgrades
 *  such a photo to `document`, and the upload refuses a file whose size changed
 *  since validation. */
export function planFileBatches(files: readonly OutboundFile[]): OutboundFile[][] {
  const visual = files.filter((f) => f.kind === 'video' || f.kind === 'photo');
  const docs = files.filter((f) => f.kind === 'document');
  const audio = files.filter((f) => f.kind === 'audio');
  return [...chunk(visual), ...chunk(docs), ...chunk(audio)];
}

function chunk(files: readonly OutboundFile[]): OutboundFile[][] {
  const out: OutboundFile[][] = [];
  for (let i = 0; i < files.length; i += MAX_MEDIA_GROUP) out.push(files.slice(i, i + MAX_MEDIA_GROUP));
  return out;
}

const DEFAULT_HEARTBEAT_MS = 2 * 60 * 1000;

/** The one short line the chat gets when a worker ends. */
function workerEndLine(worker: WorkerRun, t: Translate): string {
  const state = (s: WorkerState): string => t(`telegram.worker.${s}`);
  const verdict = worker.state === 'done' ? (worker.status ?? state('done')) : state(worker.state);
  return `A · ${worker.agentId} · ${t(`telegram.role.${worker.role}`)} · ${worker.taskId}: ${verdict}`;
}

/** The question a Telegram run is waiting on, and what the user already answered of it. */
interface PendingAsk {
  callId: string;
  question: AssignQuestion;
  mainAgentId: string;
  /** Role index → option key, accumulated over several messages. */
  chosen: Record<number, string>;
}

type RemoteRunMode = 'plan' | 'apply' | 'apply-yolo';

const modeLabel = (mode: RemoteRunMode, t: Translate): string =>
  t(`telegram.mode.${mode === 'apply-yolo' ? 'yolo' : mode}`);

/** Last path segment, for compact chat labels. */
function leaf(project: string): string {
  return project.split('/').pop() ?? project;
}

/** One-line git branch + working-tree state for `/status`. `null` means the
 *  active project is not a git repository. */
function formatBranch(info: GitInfo | null, t: Translate): string {
  if (!info) return t('telegram.status.no_git');
  const state = t(info.dirty ? 'telegram.status.dirty' : 'telegram.status.clean');
  const note =
    info.defaultBranch && info.branch !== info.defaultBranch
      ? ` ${t('telegram.status.default_branch', { branch: info.defaultBranch })}`
      : '';
  return t('telegram.status.branch', { branch: info.branch, state, note });
}

/** Context-usage % and accumulated cost lines for `/status` (S-7) — plain
 *  numbers, no progress bars. The context line is omitted when the session
 *  reported no token usage (e.g. non-Claude CLIs); the cost line always shows. */
function formatSessionStats(stats: SessionStats, translator: Translator): string[] {
  const { t } = translator;
  const fmtNum = (n: number): string => n.toLocaleString(translator.language());
  const lines: string[] = [];
  if (stats.contextTokens !== undefined) {
    if (stats.contextWindow && stats.contextWindow > 0) {
      const percent = Math.round(Math.min(stats.contextTokens / stats.contextWindow, 1) * 100);
      lines.push(t('telegram.status.context', { percent, used: fmtNum(stats.contextTokens), window: fmtNum(stats.contextWindow) }));
    } else {
      lines.push(t('telegram.status.context_tokens', { used: fmtNum(stats.contextTokens) }));
    }
  }
  lines.push(t('telegram.status.cost', { cost: stats.costUsd.toFixed(4) }));
  return lines;
}

/**
 * Streams one project's run progress back to the chat. Accumulates the latest
 * assistant text (and the files the run asked to deliver) and sends them once
 * the router calls `finish()` after `end`, with a periodic heartbeat so long
 * runs show life. One instance per active project; replaced reply target when a
 * newer message arrives for the same project.
 */
export class RunForwarder {
  private latest = '';
  private reply: ReplyFn;
  private files: FileSink | undefined;
  private readonly onFileOutcome: FileOutcomeFn | undefined;
  private readonly t: Translate;
  private readonly pendingFiles = new Map<string, { file: OutboundFile; runId?: RunId }>();
  /** Files the main process refused to relay (T-367 `file_rejected`). */
  private rejected: string[] = [];
  private agentId: string | undefined;
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedMs: number;

  constructor(
    private readonly project: string,
    reply: ReplyFn,
    private readonly now: () => number,
    private readonly heartbeatMs: number,
    options: ForwarderOptions,
  ) {
    this.t = options.t;
    this.reply = reply;
    this.files = options.files;
    this.onFileOutcome = options.onFileOutcome;
    this.startedMs = now();
  }

  /** Say something in the chat of this run (a question, a worker's line). */
  say(text: string): Promise<void> {
    return this.reply(text);
  }

  setReply(reply: ReplyFn, files?: FileSink): void {
    this.reply = reply;
    if (files) this.files = files;
  }

  handle(event: RunGatewayEvent): void {
    if (event.project !== this.project) return;
    if (event.type === 'start') {
      this.startedMs = this.now();
      if (event.agentId !== undefined) this.agentId = event.agentId;
      this.startHeartbeat();
    } else if (event.type === 'output') {
      this.latest = foldAssistantText(event.line, this.latest);
    } else if (event.type === 'file') {
      // Without a sink the file has nowhere to go; dropping it keeps a run
      // that cannot upload byte-identical to the pre-S-32 reply.
      if (this.files && !this.pendingFiles.has(event.file.path)) {
        this.pendingFiles.set(event.file.path, {
          file: event.file,
          ...(event.runId !== undefined && { runId: event.runId }),
        });
      }
    } else if (event.type === 'file_rejected') {
      if (this.files) this.rejected.push(`${event.name} (${event.reason})`);
    } else if (event.type === 'end') {
      this.stopHeartbeat();
    }
  }

  dispose(): void {
    this.stopHeartbeat();
  }

  /**
   * Final reply, then the run's files. Files are sent even when the run ended
   * in error: each one was already validated when the agent asked for it, and
   * a later failure in the run doesn't make a finished report less useful. A
   * STOPPED run is different: the user (from the chat or the app) asked it to
   * stop, so nothing more leaves the machine — its pending files are only
   * announced as not sent and audited `failed:stopped`.
   */
  async finish(code: number | null, error?: string, stopped = error === 'stopped', userError?: UserFacingError, quiet = false): Promise<void> {
    // The agent's reply is always labelled with the project it ran in, so the
    // chat stays unambiguous across projects (E-DSK-14).
    const label = `*[${leaf(this.project)}]*`;
    const body = this.latest.trim() || this.t('telegram.run.no_text');
    const footer = quiet
      ? ''
      : stopped
      ? `\n\n${this.t('telegram.run.stopped')}`
      : error
        ? `\n\n❌ *Error*${userError ? this.explain(userError) : ''} (${error})`
        : `\n\n${this.t('telegram.run.completed', { code: code ?? 0 })}`;
    const pending = [...this.pendingFiles.values()];
    this.pendingFiles.clear();
    const rejected = this.rejected;
    this.rejected = [];
    const attached = pending.length > 0 && !stopped ? `\n${this.t('telegram.run.files_follow', { count: pending.length })}` : '';
    try {
      // Quiet with nothing written and nothing to announce: no message at all.
      if (!quiet || this.latest.trim() || attached) await this.reply(`${label}\n${body}${footer}${attached}`);
    } catch {
      /* the files still go: the text failing doesn't make them unwanted */
    }
    if (stopped && pending.length > 0) {
      for (const p of pending) this.reportOutcome(p.file, p.runId, 'failed:stopped');
      await this.reply(this.t('telegram.run.files_not_sent', { count: pending.length })).catch(() => { /* best effort */ });
    }
    const failures = [...rejected, ...(stopped ? [] : await this.flushFiles(pending))];
    if (failures.length > 0) {
      await this.reply(this.t('telegram.run.send_failed', { files: failures.join(', ') })).catch(() => { /* best effort */ });
    }
  }

  /** The same `agent_error.*` texts the desktop error card shows (see `agent-error-text.ts`). */
  private explain(error: UserFacingError): string {
    const base = `agent_error.${error.code}`;
    const causeKey = error.variant ? `${base}.cause_${error.variant}` : `${base}.cause`;
    const text = (key: string, fallback: string): string => {
      const value = this.t(key, error.params);
      return plainText(value === key ? fallback : value);
    };
    return `\n${text(`${base}.title`, error.title)}\n${text(causeKey, error.cause)}`;
  }

  /** Uploads every batch; one failing never aborts the rest. Returns the
   *  failures as `name (reason)` labels. */
  private async flushFiles(pending: { file: OutboundFile; runId?: RunId }[]): Promise<string[]> {
    const sink = this.files;
    if (!sink || pending.length === 0) return [];
    const runIds = new Map(pending.map((p) => [p.file.path, p.runId]));
    const failures: string[] = [];
    for (const batch of planFileBatches(pending.map((p) => p.file))) {
      // Per-file outcome: a `PartialUploadError` says which files of the batch
      // failed (the rest went through); any other error failed them all.
      let failedOf: (f: OutboundFile) => unknown = () => undefined;
      try {
        const [only] = batch;
        if (batch.length === 1 && only) await sink.sendFile(only);
        else await sink.sendFiles(batch);
      } catch (err) {
        failedOf = err instanceof PartialUploadError ? (f) => err.failures.get(f.path) : () => err;
      }
      for (const f of batch) {
        const err = failedOf(f);
        let outcome: FileOutcome = 'delivered';
        if (err !== undefined) {
          const reason = describeError(err);
          outcome = `failed:${reason}`;
          failures.push(`${f.name} (${reason})`);
        }
        this.reportOutcome(f, runIds.get(f.path), outcome);
      }
    }
    return failures;
  }

  private reportOutcome(file: OutboundFile, runId: RunId | undefined, outcome: FileOutcome): void {
    if (!this.onFileOutcome) return;
    try {
      this.onFileOutcome(
        {
          project: this.project,
          ...(this.agentId !== undefined && { agentId: this.agentId }),
          ...(runId !== undefined && { runId }),
        },
        file,
        outcome,
      );
    } catch {
      /* auditing must never break delivery */
    }
  }

  private startHeartbeat(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      const minutes = Math.max(1, Math.round((this.now() - this.startedMs) / 60000));
      void this.reply(this.t('telegram.run.heartbeat', { project: leaf(this.project), minutes })).catch(() => { /* offline */ });
    }, this.heartbeatMs);
    this.timer.unref?.();
  }

  private stopHeartbeat(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

/**
 * Text for a Telegram message in legacy Markdown: the characters that open
 * formatting (`_ * \` [`) are dropped so an explanation never makes Telegram
 * reject the whole reply.
 */
function plainText(text: string): string {
  return text.replace(/[_*`[\]]/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Did the user stop this run (`/stop` in the chat, or Stop in the app)? A user
 * stop reaches the runner's `onError` as `cancelReason: 'user'` (label
 * "Cancelado por ti."); the end event carries it as `cancelReason` once the
 * runner publishes it, and the legacy `'stopped'` error is accepted too. Idle /
 * question timeouts are NOT user stops: those runs still deliver their files.
 */
function stoppedByUser(event: RunEndEvent): boolean {
  const { cancelReason } = event as RunEndEvent & { cancelReason?: string };
  return event.error === 'stopped' || cancelReason === 'user';
}

/** The originating chat's file uploads, when the message carries them. */
function fileSinkOf(msg: Pick<IncomingMessage, 'replyFile' | 'replyFiles'>): FileSink | undefined {
  const { replyFile, replyFiles } = msg;
  return replyFile && replyFiles ? { sendFile: replyFile, sendFiles: replyFiles } : undefined;
}

export function createCommandRouter(deps: CommandRouterDeps): CommandRouter {
  const now = deps.now ?? Date.now;
  const heartbeatMs = deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const forwarders = new Map<string, RunForwarder>();
  const { translator } = deps;
  const { t } = translator;
  // Per-project tail of finished-but-still-uploading runs: the next run's
  // final reply waits for the previous run's files, so the chat stays ordered.
  const tails = new Map<string, Promise<void>>();
  const mirrorFiles: FileSink | undefined =
    deps.pushChatFile && deps.pushChatFiles
      ? { sendFile: deps.pushChatFile, sendFiles: deps.pushChatFiles }
      : undefined;
  const forwarderOptions = (files: FileSink | undefined): ForwarderOptions => ({
    t,
    ...(files !== undefined && { files }),
    ...(deps.onFileOutcome !== undefined && { onFileOutcome: deps.onFileOutcome }),
  });
  // Run mode per session, shared with the desktop (same store). Adjustable via
  // /mode or by a leading plan/execute keyword in the message.
  const modes: RunModeAccess = deps.runModes ?? createLocalRunModes();
  const modeOf = (project: string): RemoteRunMode => modes.get(project);

  // Same auto-switch the desktop composer does: a plan verb → plan, an execute
  // verb → apply (only from plan). Tells the chat when it flips the mode.
  const applyKeywordMode = async (project: string, text: string, reply: ReplyFn): Promise<void> => {
    const next = reconcileMode(modes.get(project), text);
    if (!next) return;
    modes.set(project, next, 'remote');
    await reply(t('telegram.mode.changed', { mode: modeLabel(next, t) }));
  };

  // One subscription routes every run event to the matching project forwarder.
  // A run started from the app has no forwarder (Telegram-initiated runs
  // register one before submitting); when desktop mirroring is on we create one
  // on its `start`, pushing the user prompt first so the chat shows both sides.
  const pendingAsks = new Map<string, PendingAsk>();
  const cardResolver = createCardResolver({
    gateway: deps.gateway,
    t,
    ...(deps.cards !== undefined && { cards: deps.cards }),
    // A desktop run has no forwarder (S-77): its cards go to the authorised chat all the same.
    say: (project, text) => forwarders.get(project)?.say(text) ?? deps.pushChat?.(text) ?? Promise.resolve(),
    ...(deps.onOrphanAnswered !== undefined && { onOrphanAnswered: deps.onOrphanAnswered }),
    // S-81: a tap on a card whose run ended continues the session as a normal instruction of the chat.
    resume: async (project, framedAnswer, mode) => {
      if (deps.ports.isRunning(project)) return false;
      if (!forwarders.get(project)) {
        if (!deps.pushChat) return false;
        forwarders.set(project, new RunForwarder(project, deps.pushChat, now, heartbeatMs, forwarderOptions(mirrorFiles)));
      }
      try {
        // S-83: approving an orphaned plan switches the chat's mode, as the desktop card would.
        if (mode !== undefined && mode !== modeOf(project)) modes.set(project, mode, 'remote');
        deps.gateway.submit(project, framedAnswer, { origin: 'remote', mode: mode ?? modeOf(project) });
      } catch {
        return false;
      }
      return true;
    },
  });
  const announcedWorkers = new Set<string>();
  const announcedCheckpoints = new Set<string>();
  /** S-71: how many times each (run, rule) was announced; a loop of identical hits must not flood the chat. */
  const guardAnnounced = new Map<string, number>();
  const GUARD_ANNOUNCE_MAX = 3;

  // S-80: the instruction of the Telegram run in flight per project, so an expired login can re-run it,
  // and the login waiting for its code (one at a time: one authorised chat, one login service).
  const remoteRuns = new Map<string, { text: string; msg: IncomingMessage }>();
  /** Queued messages by project, waiting for their run to start. */
  const parked = new Map<string, Array<{ text: string; msg: IncomingMessage }>>();
  const park = (project: string, entry: { text: string; msg: IncomingMessage }): void => {
    // Capped: an item removed from the queue never starts.
    parked.set(project, [...(parked.get(project) ?? []), entry].slice(-20));
  };
  const takeParked = (project: string, text: string | undefined): { text: string; msg: IncomingMessage } | undefined => {
    const list = parked.get(project);
    const index = list?.findIndex((e) => e.text.trim() === text?.trim()) ?? -1;
    return index < 0 ? undefined : list!.splice(index, 1)[0];
  };
  interface LoginWaiter { project: string; instruction: string; msg: IncomingMessage }
  let pendingLogin: (LoginWaiter & { sessionId: string; waiting: LoginWaiter[] }) | null = null;

  const sendLoginLink = async (waiter: LoginWaiter, waiting: LoginWaiter[] = []): Promise<void> => {
    const login = deps.claudeLogin;
    if (!login) return;
    // One login, one code: a second failed run joins the pending one instead of asking for another link.
    if (pendingLogin !== null) {
      pendingLogin.waiting.push(waiter);
      await waiter.msg.reply(t('telegram.login.also_retry', { project: plainText(leaf(waiter.project)) }));
      return;
    }
    const started = await login.start();
    if (!started.ok) {
      await waiter.msg.reply(t('telegram.login.start_failed', { reason: t(`telegram.login.${started.error}`) }));
      return;
    }
    pendingLogin = { ...waiter, sessionId: started.sessionId, waiting };
    await waiter.msg.reply(t('telegram.login.link', { url: escapeMarkdown(started.url) }));
  };

  /**
   * The next plain message after the link is the code: it is never an instruction for the agent.
   * Returns false when there was no live login to give it to, so the text goes on as a normal message.
   */
  const takeLoginCode = async (text: string, msg: IncomingMessage): Promise<boolean> => {
    const pending = pendingLogin;
    const login = deps.claudeLogin;
    if (!pending || !login) return false;
    if (/^(cancelar|cancel)$/i.test(text)) {
      pendingLogin = null;
      login.cancel(pending.sessionId);
      await msg.reply(t('telegram.login.cancelled'));
      return true;
    }
    const result = await login.submitCode(pending.sessionId, text);
    if (!result.ok && result.error === 'no_session') {
      pendingLogin = null;
      return false;
    }
    try {
      await msg.deleteSelf?.();
    } catch {
      /* best effort: Telegram refuses some deletes, the login still goes on */
    }
    pendingLogin = null;
    if (result.ok) {
      await pending.msg.reply(t('telegram.login.renewed'));
      for (const waiter of [pending, ...pending.waiting]) await runInstruction(waiter.project, waiter.instruction, waiter.msg);
      return true;
    }
    await pending.msg.reply(`❌ ${t(`telegram.login.${result.error}`)}`);
    if (result.error === 'rejected') await sendLoginLink({ project: pending.project, instruction: pending.instruction, msg: pending.msg }, pending.waiting);
    return true;
  };

  deps.gateway.subscribe((event) => {
    // S-86: a routine run is silent by design. It never reaches the chat: no mirror, no cards, no lines.
    if (parseRoutineRunKey(event.project) !== null) return;
    // S-56 T12: the controller asked which agent runs each role. The run's chat shows it as text.
    if (event.type === 'ask') {
      const owner = forwarders.get(event.project);
      // S-77: a run started from the desktop has no owner chat forwarder; its cards still
      // reach the authorised chat when there is a way to draw them.
      if (!owner && !deps.cards) return;
      // S-76: with a transport the card is drawn as buttons; without one only the
      // assignment question has a text form of its own, the rest is asked as a numbered list.
      if (deps.cards || !event.assign || !owner) {
        void cardResolver
          .present({ project: event.project, callId: event.callId, tool: event.tool, card: event.card })
          .catch(() => { /* best effort: the run's own wait is bounded on the MCP side */ });
        return;
      }
      pendingAsks.set(event.project, {
        callId: event.callId,
        question: event.assign.question,
        mainAgentId: event.assign.mainAgentId,
        chosen: {},
      });
      void owner.say(renderAssignQuestionText(event.assign.question, event.assign.mainAgentId, t)).catch(() => { /* best effort */ });
      return;
    }
    // S-77: the desktop answered a card that was also in the chat.
    if (event.type === 'answered') {
      if (event.by === 'desktop') void cardResolver.settleAnswered(event.project, event.callId).catch(() => { /* cosmetic */ });
      return;
    }
    // A worker ended: one short line, nothing while it works (the heartbeat covers that).
    if (event.type === 'worker') {
      const { worker } = event;
      if (worker.state === 'queued' || worker.state === 'running') return;
      const key = `${worker.id}:${worker.state}`;
      const owner = forwarders.get(event.project);
      if (!owner || announcedWorkers.has(key)) return;
      announcedWorkers.add(key);
      void owner.say(workerEndLine(worker, t)).catch(() => { /* best effort */ });
      return;
    }
    // S-70: Devia suggests a clean cut. One line, once per suggestion, only to the chat driving the project.
    if (event.type === 'checkpoint') {
      const owner = forwarders.get(event.project);
      if (!owner || announcedCheckpoints.has(event.checkpointId)) return;
      announcedCheckpoints.add(event.checkpointId);
      void owner.say(checkpointLine(event, t)).catch(() => { /* best effort */ });
      return;
    }
    // S-71: a guard matched a tool call. One line, only to the chat driving the project; at most
    // three per (run, rule), then one "se repite", then silence. A stop is always announced.
    if (event.type === 'guard') {
      const owner = forwarders.get(event.project);
      if (!owner) return;
      const key = `${event.runId ?? ''}:${event.ruleId}`;
      const seen = guardAnnounced.get(key) ?? 0;
      guardAnnounced.set(key, seen + 1);
      if (guardAnnounced.size > 500) guardAnnounced.delete(guardAnnounced.keys().next().value as string);
      const text = event.action === 'stop' || seen < GUARD_ANNOUNCE_MAX ? guardLine(event, t) : seen === GUARD_ANNOUNCE_MAX ? guardRepeatLine(event.ruleId, t) : null;
      if (text !== null) void owner.say(text).catch(() => { /* best effort */ });
      return;
    }
    // S-102: stopped while waiting for a card that stays in the chat: the card says it all.
    // Read before `orphan` marks the card.
    const quiet = event.type === 'end' && event.cancelReason === 'question_timeout' && cardResolver.waiting(event.project);
    if (event.type === 'end') {
      pendingAsks.delete(event.project);
      // S-81: a run that ended on its own (timeout, idle, plain exit) leaves its cards tappable;
      // only a stop by the user or a guard closes them. A `busy` rejection never ran: it ends nothing.
      if (event.error !== 'busy') {
        const closes = !shouldOrphanOnEnd(event.cancelReason);
        void (closes ? cardResolver.expire(event.project) : cardResolver.orphan(event.project)).catch(() => { /* cosmetic */ });
      }
    }
    const remoteRun = event.type === 'end' ? remoteRuns.get(event.project) : undefined;
    if (event.type === 'end') remoteRuns.delete(event.project);
    // A message that was queued is answered when its own run starts.
    const waiting = event.type === 'start' ? takeParked(event.project, event.text) : undefined;
    if (waiting) {
      forwarders.set(event.project, new RunForwarder(event.project, waiting.msg.reply, now, heartbeatMs, forwarderOptions(fileSinkOf(waiting.msg))));
      remoteRuns.set(event.project, waiting);
    }
    let forwarder = forwarders.get(event.project);
    if (
      !forwarder &&
      event.type === 'start' &&
      event.text &&
      deps.pushChat &&
      deps.mirrorDesktop?.()
    ) {
      const push = deps.pushChat;
      forwarder = new RunForwarder(event.project, push, now, heartbeatMs, forwarderOptions(mirrorFiles));
      forwarders.set(event.project, forwarder);
      void push(`👤 *[${leaf(event.project)}]* ${event.text}`).catch(() => { /* offline */ });
    }
    if (!forwarder) return;
    forwarder.handle(event);
    if (event.type === 'end') {
      // Unmapped now so a new run gets a fresh forwarder, but only disposed
      // once its reply and uploads are done (finish is async).
      forwarders.delete(event.project);
      const done = forwarder;
      const tail = (tails.get(event.project) ?? Promise.resolve())
        .then(() => done.finish(event.code, event.error, stoppedByUser(event), event.userError, quiet))
        .catch(() => { /* a failed reply must not break the chain */ })
        .then(() => (event.userError?.code === 'login_expired' && remoteRun ? sendLoginLink({ project: event.project, instruction: remoteRun.text, msg: remoteRun.msg }) : undefined))
        .catch(() => { /* the error was already reported */ })
        .finally(() => done.dispose());
      tails.set(event.project, tail);
      void tail.then(() => {
        if (tails.get(event.project) === tail) tails.delete(event.project);
      });
    }
  });

  // Run an instruction in a project, registering a forwarder first so a
  // synchronous run start is never missed.
  const runInstruction = async (project: string, text: string, msg: IncomingMessage): Promise<void> => {
    const reply = msg.reply;
    const files = fileSinkOf(msg);
    // Registered before submitting: the run may start before `submit` returns.
    const existing = forwarders.get(project);
    const created = existing ? undefined : new RunForwarder(project, reply, now, heartbeatMs, forwarderOptions(files));
    if (created) forwarders.set(project, created);
    const previousRun = remoteRuns.get(project);

    remoteRuns.set(project, { text, msg });
    let result;
    try {
      result = deps.gateway.submit(project, text, { origin: 'remote', mode: modeOf(project) });
    } catch {
      if (created) forwarders.delete(project);
      remoteRuns.delete(project);
      await reply(t('telegram.run.launch_failed'));
      return;
    }
    if (result.queued) {
      // Whatever is running keeps its own forwarder; this message waits for its turn.
      if (created) {
        forwarders.delete(project);
        created.dispose();
      }
      if (previousRun) remoteRuns.set(project, previousRun);
      else remoteRuns.delete(project);
      park(project, { text, msg });
    } else {
      existing?.setReply(reply, files);
    }
    await reply(
      result.queued
        ? t('telegram.run.queued', { position: result.position ?? '?', project: leaf(project) })
        : t('telegram.run.started', { project: leaf(project) }),
    );
  };

  // Save the message's attachments and run the caption as an instruction that
  // points the agent at each downloaded file (read with its Read tool).
  const runWithAttachments = async (msg: IncomingMessage): Promise<void> => {
    const project = deps.activeProject.get();
    if (!project) {
      await msg.reply(t('telegram.no_active_project'));
      return;
    }
    const save = deps.ports.saveAttachment;
    if (!save) {
      await msg.reply(t('telegram.attachments_unavailable'));
      return;
    }
    const files = (msg.attachments ?? []).map((a) => ({
      label: attachmentLabel(a.kind, t, a.mime),
      path: save({ name: a.name, mime: a.mime, buffer: a.buffer }),
    }));
    const instruction = buildAttachmentInstruction(msg.text.trim(), files);
    await applyKeywordMode(project, msg.text, msg.reply);
    await runInstruction(project, instruction, msg);
  };

  // Resolve a `/use`/`/stop`/`/clean` argument to a project entry: an exact
  // relative path (supports nested folders like `Eviatech/devia`), a unique
  // leaf name at the root, or — when omitted — the current active project.
  const resolveProject = async (arg: string | undefined): Promise<RemoteProjectInfo | null> => {
    if (!arg) {
      const p = deps.activeProject.get();
      return p ? { path: p, name: leaf(p), runnable: deps.ports.isRunnable?.(p) ?? true } : null;
    }
    const normalized = arg.replace(/^\/+|\/+$/g, '');
    const slash = normalized.lastIndexOf('/');
    const parent = slash >= 0 ? normalized.slice(0, slash) : '';
    const siblings = await deps.ports.listProjects(parent);
    const exact = siblings.find((p) => p.path === normalized);
    if (exact) return exact;
    const root = parent === '' ? siblings : await deps.ports.listProjects('');
    const byName = root.filter((p) => p.name === normalized);
    return byName.length === 1 ? (byName[0] ?? null) : null;
  };

  // Gated shell passthrough (/exec, !). Off by default.
  const handleExec = async (command: string, reply: ReplyFn): Promise<void> => {
    if (!command) {
      await reply(t('telegram.exec.usage'));
      return;
    }
    if (!deps.ports.allowShell() || !deps.ports.runShell) {
      await reply(t('telegram.exec.disabled'));
      return;
    }
    const project = deps.activeProject.get();
    if (!project) {
      await reply(t('telegram.exec.no_project'));
      return;
    }
    await reply(t('telegram.exec.running', { project: leaf(project), command }));
    const res = await deps.ports.runShell(project, command);
    const tail = res.output.trim().slice(-3500) || t('telegram.exec.no_output');
    const status = res.timedOut ? t('telegram.exec.timeout') : t('telegram.exec.code', { code: res.code ?? 0 });
    await reply('```\n' + tail + '\n```\n' + status);
  };

  // The user's reply to the assignment question. One or several messages: what is
  // understood is kept and only the missing lines are asked again.
  const answerPendingAsk = async (project: string, text: string, reply: ReplyFn): Promise<void> => {
    const ask = pendingAsks.get(project);
    if (!ask) return;
    const skipped = /^(saltar|omitir|skip|ninguno)$/i.test(text);
    const input = skipped ? ask.question.roles.map((_, i) => `${i + 1}. a`).join('\n') : text;
    const fresh = readAssignChoices(input, ask.question);
    if (Object.keys(fresh).length === 0) {
      await reply(`${t('telegram.assign.pending')}\n${renderAssignQuestionText(ask.question, ask.mainAgentId, t)}`);
      return;
    }
    ask.chosen = { ...ask.chosen, ...fresh };
    const joined = Object.entries(ask.chosen)
      .map(([index, key]) => `${Number(index) + 1}. ${key}`)
      .join('\n');
    const parsed = parseAssignReply(joined, ask.question);
    if (!parsed.ok) {
      await reply(renderAssignRetryText(ask.question, ask.mainAgentId, parsed.retryRoles, t));
      return;
    }
    pendingAsks.delete(project);
    deps.gateway.answerTool(project, ask.callId, joined);
    await reply(t(skipped ? 'telegram.assign.skipped' : 'telegram.assign.received'));
  };

  const handler = async (msg: IncomingMessage): Promise<void> => {
    // Media messages carry a caption (the instruction) + downloaded files.
    if (msg.attachments && msg.attachments.length > 0) {
      await runWithAttachments(msg);
      return;
    }

    const text = msg.text.trim();
    if (!text) return;

    // `!command` shorthand for /exec.
    if (text.startsWith('!')) {
      await handleExec(text.slice(1).trim(), msg.reply);
      return;
    }

    // Free text → instruction in the active project.
    if (!text.startsWith('/')) {
      if (pendingLogin !== null && (await takeLoginCode(text, msg))) return;
      const project = deps.activeProject.get();
      if (!project) {
        await msg.reply(t('telegram.no_active_project'));
        return;
      }
      if (await cardResolver.takeText(project, text)) return;
      if (pendingAsks.has(project)) {
        await answerPendingAsk(project, text, msg.reply);
        return;
      }
      await applyKeywordMode(project, text, msg.reply);
      await runInstruction(project, text, msg);
      return;
    }

    const parts = text.split(/\s+/);
    const cmd = parts[0];
    const arg = parts.slice(1).join(' ').trim() || undefined;

    switch (cmd) {
      case '/help':
      case '/start':
        await msg.reply(buildHelpText(t));
        return;

      case '/projects': {
        const active = deps.activeProject.get();
        // Browse into the active folder only when it's a container (not a
        // runnable project); otherwise list the workspace root.
        const base = active && deps.ports.isRunnable && !deps.ports.isRunnable(active) ? active : '';
        const projects = await deps.ports.listProjects(base);
        const header = base ? t('telegram.projects.contents', { path: base }) : t('telegram.projects.title');
        const lines: string[] = [];
        if (base) {
          const slash = base.lastIndexOf('/');
          const parent = slash >= 0 ? base.slice(0, slash) : '';
          lines.push(parent ? `⬆️ \`/use ${parent}\`` : t('telegram.projects.back_root'));
        }
        if (projects.length === 0) {
          lines.push(t(base ? 'telegram.projects.no_subfolders' : 'telegram.projects.none'));
        } else {
          for (const p of projects) {
            const icon = p.runnable ? '📦' : '📂';
            const marks = `${p.path === active ? '➡️ ' : ''}${deps.ports.isRunning(p.path) ? '🟢 ' : ''}`;
            lines.push(`${icon} ${marks}\`/use ${p.path}\``);
          }
        }
        await msg.reply(`${header}\n${lines.join('\n')}`);
        return;
      }

      case '/use': {
        if (!arg) {
          // No argument returns to the workspace root: it clears the active
          // project so navigation starts fresh. This implements the
          // `⬆️ /use (volver a la raíz)` hint shown by /projects — without it
          // there was no way to deselect a project once one was active.
          if (deps.activeProject.get()) deps.activeProject.set(null);
          await msg.reply(t('telegram.use.root'));
          return;
        }
        const resolved = await resolveProject(arg);
        if (!resolved) {
          await msg.reply(t('telegram.use.not_found', { name: arg }));
          return;
        }
        deps.activeProject.set(resolved.path);
        // Switch the desktop app to the project too (only for real projects;
        // a container folder is just navigation context for /projects).
        if (resolved.runnable) deps.onActiveProjectChange?.(resolved.path);
        await msg.reply(
          resolved.runnable
            ? t('telegram.use.active', { project: leaf(resolved.path), mode: modeLabel(modeOf(resolved.path), t) })
            : t('telegram.use.folder', { project: leaf(resolved.path) }),
        );
        return;
      }

      case '/status': {
        const project = deps.activeProject.get();
        const agent = deps.ports.agentLabel(project ?? undefined);
        if (!project) {
          await msg.reply(t('telegram.status.none', { agent }));
          return;
        }
        const running = t(deps.ports.isRunning(project) ? 'telegram.status.running' : 'telegram.status.idle');
        const lines = [t('telegram.status.title'), t('telegram.status.project', { project: leaf(project) })];
        // gitInfo is optional (decoupled): undefined → omit the line, null →
        // "no git repo", otherwise show branch + dirty state.
        const git = deps.ports.gitInfo?.(project);
        if (git !== undefined) lines.push(formatBranch(git, t));
        lines.push(running, t('telegram.status.agent', { agent }), t('telegram.status.mode', { mode: modeLabel(modeOf(project), t) }));
        // S-7: context usage % + accumulated cost of the active session.
        const stats = deps.ports.sessionStats?.(project);
        if (stats) lines.push(...formatSessionStats(stats, translator));
        await msg.reply(lines.join('\n'));
        return;
      }

      case '/sync': {
        const project = deps.activeProject.get();
        if (!project) {
          await msg.reply(t('telegram.sync.no_project'));
          return;
        }
        const sync = deps.ports.syncGit;
        if (!sync) {
          await msg.reply(t('telegram.sync.unavailable'));
          return;
        }
        // Precondition check matches StatusbarComponent.canSync so /sync only
        // runs when the footer button would too (no surprises from remote).
        const info = deps.ports.gitInfo?.(project) ?? null;
        if (!info) {
          await msg.reply(t('telegram.sync.not_repo', { project: leaf(project) }));
          return;
        }
        if (!info.defaultBranch) {
          await msg.reply(
            t('telegram.sync.no_default', { project: leaf(project) }),
          );
          return;
        }
        if (info.branch === info.defaultBranch) {
          await msg.reply(t('telegram.sync.already', { branch: info.defaultBranch, project: leaf(project) }));
          return;
        }
        if (info.dirty) {
          await msg.reply(
            t('telegram.sync.dirty', { project: leaf(project), branch: info.branch }),
          );
          return;
        }
        await msg.reply(
          t('telegram.sync.running', { project: leaf(project), from: info.branch, to: info.defaultBranch }),
        );
        const result = await sync(project);
        if (result.ok) {
          await msg.reply(`✅ ${result.message}`);
        } else {
          const tail = result.message ? `\n\`\`\`\n${result.message}\n\`\`\`` : '';
          await msg.reply(`${t('telegram.sync.failed')}${tail}`);
        }
        return;
      }

      case '/mode': {
        const map: Record<string, RemoteRunMode> = {
          plan: 'plan',
          apply: 'apply',
          yolo: 'apply-yolo',
          'apply-yolo': 'apply-yolo',
        };
        const modeProject = deps.activeProject.get();
        if (!modeProject) {
          await msg.reply(t('telegram.mode.no_project'));
          return;
        }
        if (!arg) {
          await msg.reply(t('telegram.mode.current', { mode: modeLabel(modeOf(modeProject), t) }));
          return;
        }
        const next = map[arg.toLowerCase()];
        if (!next) {
          await msg.reply(t('telegram.mode.invalid'));
          return;
        }
        modes.set(modeProject, next, 'remote');
        await msg.reply(t('telegram.mode.set', { mode: modeLabel(next, t) }));
        return;
      }

      case '/agent': {
        const project = deps.activeProject.get() ?? undefined;
        await msg.reply(t('telegram.agent', { agent: deps.ports.agentLabel(project) }));
        return;
      }

      case '/subagents': {
        const workers = deps.ports.workers;
        if (!workers) {
          await msg.reply(t('telegram.workers_unavailable'));
          return;
        }
        const target = await resolveProject(arg);
        if (!target) {
          await msg.reply(t('telegram.no_active_project_short'));
          return;
        }
        const live = workers.list(target.path);
        if (live.length === 0) {
          await msg.reply(t('telegram.workers.none', { project: leaf(target.path) }));
          return;
        }
        const lines = live.map((w) => `${w.id} · ${w.agentId} · ${t(`telegram.role.${w.role}`)} · ${w.taskId} · ${t(`telegram.worker.${w.state}`)}`);
        await msg.reply(t('telegram.workers.list', { project: leaf(target.path), lines: lines.join('\n') }));
        return;
      }

      case '/killsub': {
        const workers = deps.ports.workers;
        if (!workers) {
          await msg.reply(t('telegram.workers_unavailable'));
          return;
        }
        if (!arg) {
          await msg.reply(t('telegram.killsub.usage'));
          return;
        }
        if (arg.toLowerCase() === 'all') {
          const project = deps.activeProject.get();
          if (!project) {
            await msg.reply(t('telegram.no_active_project_short'));
            return;
          }
          const count = workers.cancelAll(project);
          await msg.reply(count > 0 ? t('telegram.killsub.all', { count, project: leaf(project) }) : t('telegram.killsub.none', { project: leaf(project) }));
          return;
        }
        await msg.reply(t(workers.cancel(arg) ? 'telegram.killsub.one' : 'telegram.killsub.not_found', { id: arg }));
        return;
      }

      case '/exec': {
        await handleExec(arg ?? '', msg.reply);
        return;
      }

      case '/stop': {
        const target = await resolveProject(arg);
        if (!target) {
          await msg.reply(t('telegram.stop.no_project'));
          return;
        }
        const { path: project } = target;
        const wasRunning = deps.ports.isRunning(project);
        pendingAsks.delete(project);
        void cardResolver.expire(project).catch(() => { /* cosmetic */ });
        deps.ports.workers?.cancelAll(project);
        deps.gateway.stop(project);
        await msg.reply(t(wasRunning ? 'telegram.stop.done' : 'telegram.stop.nothing', { project: leaf(project) }));
        return;
      }

      case '/clean': {
        const target = await resolveProject(arg);
        if (!target) {
          await msg.reply(t('telegram.clean.no_project'));
          return;
        }
        const { path: project } = target;
        pendingAsks.delete(project);
        void cardResolver.expire(project).catch(() => { /* cosmetic */ });
        deps.ports.workers?.cancelAll(project);
        deps.gateway.resetSession(project);
        await msg.reply(t('telegram.clean.done', { project: leaf(project) }));
        return;
      }

      default:
        await msg.reply(t('telegram.unknown_command', { command: cmd ?? '' }));
    }
  };
  return Object.assign(handler, { handleCallback: cardResolver.handleCallback });
}
