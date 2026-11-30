import {
  parseWorkerReport,
  renderWorkerReport,
  type WorkerReport,
} from '../../../../shared/domain/cross-agent';
import type { CrossAgentConfig } from '../../../../shared/domain/cross-agent-config';
import {
  combineVerdicts,
  pickReviewers,
  type DualReviewReceipt,
  type DualVerdict,
  type ProjectDualReview,
  type ReviewerOutcome,
} from '../../../../shared/domain/dual-review';
import type { RunMode } from '../../../../shared/domain/run-capabilities';
import type { SendInstructionResult } from '../../../../shared/domain/queue';
import type { ReviewReceiptSink } from '../../../shared/ports/review-receipt.port';
import type { RunCompletion } from '../../../shared/ports/run-completion.port';
import type { RunSubmitOptions } from '../../../shared/run-gateway';
import { worktreeRefFor, type WorktreeRef } from '../../git/domain/worktree-ref';
import type { EnsureWorktreeResult } from '../../git/infrastructure/cli-git-worktree-manager';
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
    const base = req.baseSha ?? deps.baseFor(req.controllerCwd);
    if (base === null) {
      return incomplete('Could not find where this work starts (no merge-base with the default branch). Pass baseSha.');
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
      for (const agentId of picked.agents) {
        slots.push(
          await deps.registry.acquire(req.parentKey, { taskId: req.taskId, role: 'reviewer', agentId, turnId: req.turnId }),
        );
      }
    } catch (err) {
      for (const slot of slots) slot.release('failed');
      if (err instanceof WorkerLimitError) return incomplete(err.message);
      throw err;
    }

    const prompt = buildDualReviewPrompt({ taskId: req.taskId, baseSha: base, headSha: head });
    const settled = await Promise.all(
      picked.agents.map((agentId, i) => this.runReviewer(req, agentId, slots[i] as WorkerSlot, prompt, head, cfg)),
    );
    const [a, b] = [settled[0] as Settled, settled[1] as Settled];
    const verdict = combineVerdicts(a.outcome, b.outcome);
    const receipt: DualReviewReceipt = {
      taskId: req.taskId,
      commit: identity,
      checkedAt: deps.now(),
      verdict,
      reviewers: [a.outcome, b.outcome],
    };
    deps.sink.record(checkout, req.taskId, receipt);

    const untrusted = [a, b].filter((s) => !s.outcome.trusted).map((s) => s.outcome.agentId);
    const lines = [
      `DUAL REVIEW: ${verdict} (${a.outcome.agentId} + ${b.outcome.agentId}) at ${identity.slice(0, 8)}`,
      ...(untrusted.length > 0
        ? [`Not trusted (they changed their worktree): ${untrusted.join(', ')}. Their verdict does not count.`]
        : []),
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
    prompt: string,
    head: string,
    cfg: CrossAgentConfig,
  ): Promise<Settled> {
    const { deps } = this;
    const { run } = slot;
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
      const ensured = deps.ensureWorktree(ref, head);
      if (!ensured.ok) {
        slot.release('failed');
        return failed(`Could not create the reviewer's worktree (${ensured.code}); this reviewer did not run.`);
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
              : `The ${agentId} reviewer run failed: ${result.error ?? 'unknown error'}.`;
        return failed(why);
      }
      const report = parseWorkerReport(result.finalText);
      const after = deps.inspect(ref.worktreeDir);
      const trusted = after.head === before.head && !(after.dirty && !before.dirty);
      slot.release('done', report.status);
      const outcome: ReviewerOutcome = { agentId, status: report.status, summary: report.summary, trusted };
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
