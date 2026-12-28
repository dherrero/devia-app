import { renderWorkerReport, type WorkerReport } from '../../../../shared/domain/cross-agent';
import type { CrossAgentConfig } from '../../../../shared/domain/cross-agent-config';
import {
  combineVerdicts,
  parseDualStatus,
  pickReviewers,
  type DualReviewReceipt,
  type DualVerdict,
  type ProjectDualReview,
  type ReviewerOutcome,
} from '../../../../shared/domain/dual-review';
import type { RunMode } from '../../../../shared/domain/run-capabilities';
import type { SendInstructionResult } from '../../../../shared/domain/queue';
import { redactSecrets } from '../../../shared/redact-secrets';
import type { ReviewReceiptSink } from '../../../shared/ports/review-receipt.port';
import type { RunCompletion } from '../../../shared/ports/run-completion.port';
import type { RunSubmitOptions } from '../../../shared/run-gateway';
import { worktreeRefFor, type WorktreeRef } from '../../git/domain/worktree-ref';
import type { EnsureWorktreeResult } from '../../git/infrastructure/cli-git-worktree-manager';
import { agentErrorText } from './agent-error-text';
import { buildDualReviewPrompt } from './worker-prompt';
import { WorkerLimitError, type WorkerRegistry, type WorkerSlot } from './worker-registry';

export interface ReviewDualDeps {
  config: () => CrossAgentConfig;
  registry: WorkerRegistry;
  completion: RunCompletion;
  submit: (project: string, text: string, opts: RunSubmitOptions) => SendInstructionResult;
  stop: (runKey: string) => boolean;
  deviaDir: () => string;
  /** Absolute checkout of a workspace project, or null when it is outside the workspace. */
  projectDir: (project: string) => string | null;
  headOf: (cwd: string) => string | null;
  ensureWorktree: (ref: WorktreeRef, baseRef: string) => EnsureWorktreeResult;
  /** Removes a reviewer's worktree AND branch. Best effort. */
  removeWorktree: (ref: WorktreeRef) => void;
  newId: () => string;
  inspect: (cwd: string) => { head: string | null; dirty: boolean };
  /** Installed and authenticated CLI agents. */
  usableAgents: () => Promise<string[]>;
  settings: (project: string) => { dualReview: ProjectDualReview; roleReviewer?: string };
  /** HEAD, or `<HEAD>+<tree>` when the tree differs from HEAD (uncommitted work). */
  identity: (cwd: string) => string | undefined;
  /** Merge-base of HEAD with the project's default branch. */
  baseFor: (cwd: string) => string | null;
  /** True when `ancestor` is `descendant` or lies in its history. */
  isAncestor: (cwd: string, ancestor: string, descendant: string) => boolean;
  /** Number of commits in `base..head`, or null when it cannot be told. */
  commitCount: (cwd: string, base: string, head: string) => number | null;
  /**
   * A fingerprint of the controller checkout and its refs (HEAD, working tree, branches
   * other than Devia's own session branches). A reviewer that moves anything shows here.
   */
  guard: (cwd: string) => string;
  /** How long to wait for the second slot before giving up (default 60 s). */
  slotWaitMs?: number;
  sink: ReviewReceiptSink;
  now: () => string;
}

export interface ReviewDualRequest {
  /** The BASE project (memory and kanban identity), never a worktree. */
  project: string;
  parentKey: string;
  turnId: string;
  taskId: string;
  mode: RunMode;
  controllerCwd: string;
  controllerAgent: string;
  baseSha?: string;
}

export interface ReviewDualResult {
  verdict: DualVerdict;
  /** The text the controller receives. */
  rendered: string;
  receipt?: DualReviewReceipt;
}

const SHA_RE = /^[0-9a-f]{7,40}$/i;
const SLOT_WAIT_MS = 60_000;
const SUMMARY_CAP = 2000;

/** Keeps the END: a report narrates first and lists its findings last. */
function cap(text: string): string {
  return text.length > SUMMARY_CAP ? `…${text.slice(-SUMMARY_CAP)}` : text;
}

/** Resolves with the value, or 'timeout' when it takes longer. The late value is left to the caller. */
async function waitFor<T>(promise: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Two independent reviewers of the controller's own commits (S-69).
 *
 * Each reviewer is a real run of a DIFFERENT agent in its OWN worktree cut from
 * the controller's HEAD, with the same brief and no knowledge of the other. The
 * verdict is computed from the parsed STATUS lines, never from free text, and a
 * reviewer that changed its worktree is not trusted. Every failure is an
 * `incomplete` result, never an exception, and never an approval.
 */
export class ReviewDualUseCase {
  constructor(private readonly deps: ReviewDualDeps) {}

  async execute(req: ReviewDualRequest): Promise<ReviewDualResult> {
    const { deps } = this;
    const incomplete = (message: string): ReviewDualResult => ({
      verdict: 'incomplete',
      rendered: `DUAL REVIEW: incomplete\n${message}\nDo NOT treat this work as reviewed. Ask the user how to proceed.`,
    });

    const cfg = deps.config();
    if (!cfg.enabled) return incomplete('Cross-agent workers are turned off in Settings.');
    if (deps.registry.rejectIfWorker(req.parentKey)) {
      return incomplete('A worker cannot launch workers: delegation goes one level deep only.');
    }
    if (req.mode === 'plan') return incomplete('Plan mode cannot launch workers: a worker never has more permission than its controller.');
    const settings = deps.settings(req.project);
    if (settings.dualReview.mode === 'off') return incomplete('Dual review is turned off for this project (Settings → Execution).');
    if (cfg.maxConcurrent < 2) {
      return incomplete('Dual review needs at least 2 workers at once: raise "workers at once" in Settings → Execution.');
    }
    if (req.baseSha !== undefined && !SHA_RE.test(req.baseSha)) {
      return incomplete('The baseSha argument must be a commit hash of 7 to 40 hexadecimal characters.');
    }

    const identity = deps.identity(req.controllerCwd);
    if (identity === undefined) return incomplete('Could not read the git state of the controller checkout.');
    if (identity.includes('+')) {
      return incomplete('The controller checkout has uncommitted changes. The review covers commits: commit your work first.');
    }
    const head = deps.headOf(req.controllerCwd);
    if (head === null) return incomplete('Could not read the controller HEAD.');
    const defaultBase = deps.baseFor(req.controllerCwd);
    let base: string | null = defaultBase;
    if (req.baseSha !== undefined) {
      // An explicit base may WIDEN the range (an older commit), never narrow it: the author
      // picks it, and a base at HEAD would leave nothing to review.
      if (!deps.isAncestor(req.controllerCwd, req.baseSha, head)) {
        return incomplete('The baseSha is not an ancestor of HEAD, so it does not describe the work to review.');
      }
      if (defaultBase !== null && !deps.isAncestor(req.controllerCwd, req.baseSha, defaultBase)) {
        return incomplete('The baseSha would narrow the review: it must be the default merge-base or an older commit.');
      }
      base = req.baseSha;
    }
    if (base === null) {
      return incomplete('Could not find where this work starts (no merge-base with the default branch). Pass baseSha.');
    }
    const commitCount = deps.commitCount(req.controllerCwd, base, head);
    if (commitCount === null) return incomplete('Could not count the commits to review.');
    if (commitCount === 0) {
      return incomplete('There are no commits in the range to review (the work starts at HEAD). Check the base or commit your work.');
    }
    const checkout = deps.projectDir(req.project);
    if (checkout === null) return incomplete(`The project "${req.project}" is outside the workspace; no worktree can be made.`);

    const picked = pickReviewers({
      usable: await deps.usableAgents(),
      controllerAgent: req.controllerAgent,
      ...(settings.dualReview.reviewers !== undefined && { configured: settings.dualReview.reviewers }),
      ...(settings.roleReviewer !== undefined && { roleReviewer: settings.roleReviewer }),
    });
    if (!picked.ok) return incomplete(picked.reason);

    const slots: WorkerSlot[] = [];
    try {
      slots.push(await deps.registry.acquire(req.parentKey, { taskId: req.taskId, role: 'reviewer', agentId: picked.agents[0], turnId: req.turnId }));
      const second = deps.registry.acquire(req.parentKey, { taskId: req.taskId, role: 'reviewer', agentId: picked.agents[1], turnId: req.turnId });
      const waited = await waitFor(second, deps.slotWaitMs ?? SLOT_WAIT_MS);
      if (waited === 'timeout') {
        // Never sit on one slot waiting for another: two dual reviews (or one plus a worker) could wait for each other forever.
        for (const slot of slots) slot.release('cancelled');
        void second.then((late) => late.release('cancelled'), () => undefined);
        return incomplete('The other workers are busy: two reviewer slots could not be had in time. Try again when they finish.');
      }
      slots.push(waited);
    } catch (err) {
      for (const slot of slots) slot.release('failed');
      if (err instanceof WorkerLimitError) return incomplete(err.message);
      throw err;
    }

    const guardBefore = deps.guard(req.controllerCwd);
    const settled = await Promise.all(
      picked.agents.map((agentId, i) =>
        this.runReviewer(req, agentId, slots[i] as WorkerSlot, { base: base as string, head }, cfg),
      ),
    );
    // A reviewer is told not to touch anything, but nothing enforces it: if the controller's
    // checkout or refs moved while they ran, no verdict can be relied on.
    const controllerMoved = deps.guard(req.controllerCwd) !== guardBefore;
    const [a, b] = [settled[0] as Settled, settled[1] as Settled];
    if (controllerMoved) {
      a.outcome.trusted = false;
      b.outcome.trusted = false;
    }
    const verdict = combineVerdicts(a.outcome, b.outcome);
    const receipt: DualReviewReceipt = {
      taskId: req.taskId,
      commit: identity,
      base,
      commitCount,
      checkedAt: deps.now(),
      verdict,
      reviewers: [a.outcome, b.outcome],
    };
    const stored = deps.sink.record(checkout, req.taskId, receipt);

    const untrusted = [a, b].filter((s) => !s.outcome.trusted).map((s) => s.outcome.agentId);
    const lines = [
      `DUAL REVIEW: ${verdict} (${a.outcome.agentId} + ${b.outcome.agentId}) at ${identity.slice(0, 8)}`,
      ...(controllerMoved
        ? ['The controller checkout or its branches changed while the reviewers ran: no verdict can be trusted.']
        : untrusted.length > 0
          ? [`Not trusted (they changed their worktree): ${untrusted.join(', ')}. Their verdict does not count.`]
          : []),
      ...(stored ? [] : ['The receipt could not be stored on the task (task not found or the board is not ready).']),
      ...(verdict === 'incomplete' ? ['Do NOT treat this work as reviewed.'] : []),
      '',
      a.rendered,
      '',
      b.rendered,
    ];
    return { verdict, rendered: lines.join('\n'), receipt };
  }

  private async runReviewer(
    req: ReviewDualRequest,
    agentId: string,
    slot: WorkerSlot,
    range: { base: string; head: string },
    cfg: CrossAgentConfig,
  ): Promise<Settled> {
    const { deps } = this;
    const { run } = slot;
    const nonce = deps.newId().replaceAll('-', '').slice(0, 16);
    const prompt = buildDualReviewPrompt({ taskId: req.taskId, baseSha: range.base, headSha: range.head, nonce });
    const failed = (summary: string, trusted = true): Settled => {
      const report: WorkerReport = { status: 'BLOCKED', summary, commits: [], raw: summary };
      return {
        outcome: { agentId, status: 'FAILED', summary, trusted },
        rendered: renderWorkerReport({ ...report, agentId, role: 'reviewer', taskId: req.taskId }),
      };
    };
    const checkout = deps.projectDir(req.project) as string;
    const sessionId = deps.newId();
    const ref = worktreeRefFor(deps.deviaDir(), checkout, sessionId);
    let created = false;
    try {
      if (run.state === 'cancelled') {
        slot.release('cancelled');
        return failed('The review was cancelled before it started.');
      }
      const ensured = deps.ensureWorktree(ref, range.head);
      if (!ensured.ok) {
        slot.release('failed');
        return failed(`Could not create the reviewer's worktree (${ensured.code}); this reviewer did not run.`);
      }
      if (!ensured.created) {
        // It already existed: it is not ours, so it is neither used nor removed.
        slot.release('failed');
        return failed('The reviewer worktree already existed, so it was not used (and was not removed).');
      }
      created = true;
      const before = deps.inspect(ref.worktreeDir);
      deps.registry.registerCancel(run.id, () => deps.stop(run.runKey));
      // Subscribe BEFORE submitting: a run can end synchronously.
      const done = deps.completion.await(run.runKey, {
        timeoutMs: cfg.defaultTimeoutSec * 1000,
        onTimeout: () => {
          deps.stop(run.runKey);
        },
      });
      const submitted = deps.submit(req.project, prompt, {
        mode: req.mode,
        origin: 'renderer',
        runKey: run.runKey,
        sessionId,
        isolate: true,
        agentIdOverride: agentId,
      });
      if (submitted.queued) {
        deps.stop(run.runKey);
        slot.release('failed');
        return failed('The reviewer run was queued instead of started; it was abandoned.');
      }
      const result = await done;
      if (result.status !== 'done') {
        slot.release(result.status);
        const why =
          result.status === 'timeout'
            ? `The reviewer timed out after ${cfg.defaultTimeoutSec} seconds and was stopped.`
            : result.status === 'cancelled'
              ? 'The reviewer was cancelled before it finished.'
              : `The ${agentId} reviewer run failed: ${agentErrorText(result.agentError ?? result.error ?? 'unknown error')}.`;
        return failed(why);
      }
      const parsed = parseDualStatus(result.finalText, nonce);
      // A BLOCKED with an agent error is most likely the error, not a verdict: say which.
      const summary =
        parsed.status === 'BLOCKED' && result.agentError !== undefined
          ? `The agent reported an error: ${agentErrorText(result.agentError)}\n${cap(redactSecrets(parsed.summary))}`
          : cap(redactSecrets(parsed.summary));
      const report: WorkerReport = { status: parsed.status, summary, commits: [], raw: summary };
      const after = deps.inspect(ref.worktreeDir);
      const trusted = after.head === before.head && !(after.dirty && !before.dirty);
      slot.release('done', report.status);
      const outcome: ReviewerOutcome = { agentId, status: report.status, summary, trusted };
      return {
        outcome,
        rendered: renderWorkerReport({ ...report, agentId, role: 'reviewer', taskId: req.taskId }),
      };
    } catch (err) {
      slot.release('failed');
      return failed(`The reviewer could not be started: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (created) deps.removeWorktree(ref);
    }
  }
}

interface Settled {
  outcome: ReviewerOutcome;
  rendered: string;
}
