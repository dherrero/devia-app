import { MAIN_AGENT, type WorkerStatus } from './cross-agent';

/**
 * Dual review (S-69): two DIFFERENT agents review the controller's commits
 * independently and the verdict is computed here, never read from free text.
 * Pure domain: no Node, no Electron.
 */

export type DualReviewMode = 'off' | 'sensitive' | 'always';
const MODES: readonly DualReviewMode[] = ['off', 'sensitive', 'always'];

export interface ProjectDualReview {
  mode: DualReviewMode;
  /** 0..2 agent ids the user fixed; absent = automatic. */
  reviewers?: string[];
}

export const DEFAULT_DUAL_REVIEW: Readonly<ProjectDualReview> = Object.freeze({ mode: 'sensitive' as const });

export function sanitizeDualReview(raw: unknown): ProjectDualReview {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_DUAL_REVIEW };
  const r = raw as Record<string, unknown>;
  const mode = MODES.find((m) => m === r['mode']);
  if (mode === undefined) return { ...DEFAULT_DUAL_REVIEW };
  const reviewers = Array.isArray(r['reviewers'])
    ? [...new Set((r['reviewers'] as unknown[]).filter((x): x is string => typeof x === 'string' && x.length > 0))].slice(0, 2)
    : [];
  return reviewers.length > 0 ? { mode, reviewers } : { mode };
}

export type ReviewerChoice = { ok: true; agents: [string, string] } | { ok: false; reason: string };

/**
 * Two distinct agents. Order of preference: the ones the user fixed, the
 * project's reviewer role, then any other usable agent that is not the
 * controller, and the controller's own agent only as a last resort.
 */
export function pickReviewers(input: {
  usable: string[];
  controllerAgent: string;
  configured?: string[];
  roleReviewer?: string;
}): ReviewerChoice {
  const usable = [...new Set(input.usable)];
  const isUsable = (id: string): boolean => usable.includes(id);
  const ordered: string[] = [
    ...(input.configured ?? []).filter(isUsable),
    ...(input.roleReviewer !== undefined && input.roleReviewer !== MAIN_AGENT && isUsable(input.roleReviewer)
      ? [input.roleReviewer]
      : []),
    ...usable.filter((id) => id !== input.controllerAgent),
    ...usable.filter((id) => id === input.controllerAgent),
  ];
  const distinct = [...new Set(ordered)];
  if (distinct.length < 2) {
    return {
      ok: false,
      reason: `Dual review needs two different usable agents and Devia found ${distinct.length}. It will not approve with a single review.`,
    };
  }
  return { ok: true, agents: [distinct[0] as string, distinct[1] as string] };
}

export interface ReviewerOutcome {
  agentId: string;
  status: WorkerStatus | 'FAILED';
  summary: string;
  /** False when the reviewer changed its worktree: its verdict cannot be relied on. */
  trusted: boolean;
}

export type DualVerdict = 'approved' | 'concerns' | 'incomplete';

export function combineVerdicts(a: ReviewerOutcome, b: ReviewerOutcome): DualVerdict {
  const both = [a, b];
  if (both.some((o) => !o.trusted)) return 'incomplete';
  if (both.every((o) => o.status === 'DONE')) return 'approved';
  if (both.every((o) => o.status === 'DONE' || o.status === 'DONE_WITH_CONCERNS')) return 'concerns';
  return 'incomplete';
}

export interface DualReviewReceipt {
  taskId: string;
  /** Where the reviewed range starts, and how many commits it holds: a narrowed range must be visible. */
  base: string;
  commitCount: number;
  /** HEAD, or `<HEAD>+<tree>` when the working tree differs: the code that was reviewed. */
  commit: string;
  checkedAt: string;
  verdict: DualVerdict;
  reviewers: ReviewerOutcome[];
}

export function shouldOfferDualReview(input: {
  crossAgentEnabled: boolean;
  mode: DualReviewMode;
  distinctUsable: number;
}): boolean {
  return input.crossAgentEnabled && input.mode !== 'off' && input.distinctUsable >= 2;
}

const FINAL_STATUS = /^STATUS:\s*(DONE_WITH_CONCERNS|DONE|NEEDS_CONTEXT|BLOCKED)\s+(\S+)\s*$/;

/**
 * The status of ONE reviewer's report. It is read only from the LAST non-empty
 * line, and only when that line carries the nonce Devia put in THIS reviewer's
 * prompt: a `STATUS:` line planted in the work under review (a commit message,
 * a file, the task) neither comes last nor knows the nonce. Anything else is
 * `BLOCKED`, so a forged or missing line can never approve. Never throws.
 */
export function parseDualStatus(text: string, nonce: string): { status: WorkerStatus; summary: string } {
  const raw = typeof text === 'string' ? text : '';
  const lines = raw.replace(/\s+$/, '').split('\n');
  const last = lines[lines.length - 1] ?? '';
  const match = FINAL_STATUS.exec(last.trim());
  if (match && nonce.length > 0 && match[2] === nonce) {
    return { status: match[1] as WorkerStatus, summary: lines.slice(0, -1).join('\n').trim() };
  }
  return {
    status: 'BLOCKED',
    summary: 'The reviewer did not end its report with the required final STATUS line, so nothing it said counts as a verdict.',
  };
}
