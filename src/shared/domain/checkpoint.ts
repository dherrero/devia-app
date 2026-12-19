/**
 * Checkpoints at the natural boundaries of the kanban (S-70): when a task is
 * closed, a plan is approved or a spec is finished, Devia can suggest a clean
 * cut before the context degrades. Pure domain: no Node, no Electron.
 */

export type CheckpointBoundary = 'plan_approved' | 'task_closed' | 'spec_done';

export interface CheckpointSettings {
  enabled: boolean;
  /** Context fill (percent) from which a task or a plan boundary suggests a cut. */
  thresholdPercent: number;
}

export const DEFAULT_CHECKPOINT_SETTINGS: Readonly<CheckpointSettings> = Object.freeze({
  enabled: true,
  thresholdPercent: 50,
});

const MIN_THRESHOLD = 10;
const MAX_THRESHOLD = 95;
/** After a suggestion, the next one in the same session needs this many more points. */
const RENOTIFY_POINTS = 10;

/** Repair a persisted (possibly absent or malformed) block. */
export function normalizeCheckpointSettings(raw: unknown): CheckpointSettings {
  const r = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const enabled = typeof r['enabled'] === 'boolean' ? r['enabled'] : DEFAULT_CHECKPOINT_SETTINGS.enabled;
  const t = r['thresholdPercent'];
  const thresholdPercent =
    typeof t === 'number' && Number.isFinite(t)
      ? Math.min(MAX_THRESHOLD, Math.max(MIN_THRESHOLD, Math.round(t)))
      : DEFAULT_CHECKPOINT_SETTINGS.thresholdPercent;
  return { enabled, thresholdPercent };
}

export interface CheckpointDecision {
  suggest: boolean;
  reason: 'disabled' | 'spec_done' | 'over_threshold' | 'under_threshold' | 'unknown_context' | 'too_soon';
}

/**
 * Whether a boundary deserves a suggestion. The context percentage is NEVER
 * guessed: an agent that does not report it (`null`) only gets the suggestion
 * when a spec is finished, which is a natural cut on its own.
 */
export function decideCheckpoint(input: {
  boundary: CheckpointBoundary;
  contextPercent: number | null;
  settings: CheckpointSettings;
  /** Context fill at the previous suggestion in THIS session, if any. */
  lastSuggestedPercent?: number | null;
}): CheckpointDecision {
  const { boundary, contextPercent, settings, lastSuggestedPercent } = input;
  if (!settings.enabled) return { suggest: false, reason: 'disabled' };
  if (boundary === 'spec_done') return { suggest: true, reason: 'spec_done' };
  if (contextPercent === null) return { suggest: false, reason: 'unknown_context' };
  if (contextPercent < settings.thresholdPercent) return { suggest: false, reason: 'under_threshold' };
  // Capped at 100: a suggestion at 95% must not silence every later one for good.
  if (typeof lastSuggestedPercent === 'number' && contextPercent < Math.min(lastSuggestedPercent + RENOTIFY_POINTS, 100)) {
    return { suggest: false, reason: 'too_soon' };
  }
  return { suggest: true, reason: 'over_threshold' };
}

export interface CheckpointBriefInput {
  specId: string;
  specTitle: string;
  boundary: CheckpointBoundary;
  closedTaskId?: string;
  openTasks: Array<{ id: string; title: string; column: string }>;
  branch?: string;
  head?: string;
  contextPercent: number | null;
}

const TITLE_MAX = 200;

/**
 * Titles come from the agent through the kanban: collapse any newline or run of
 * spaces so a title cannot forge extra lines of the brief, and cap its length.
 */
function oneLine(text: string, max = TITLE_MAX): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** The text saved in memory at a checkpoint: where the work stands, not what was said. */
export function buildCheckpointBrief(input: CheckpointBriefInput): string {
  const lines: string[] = [`Checkpoint for spec ${oneLine(input.specId, 64)}: ${oneLine(input.specTitle)}`];
  if (input.boundary === 'spec_done') lines.push('The spec is finished: there are no open tasks left.');
  else if (input.boundary === 'plan_approved') lines.push('The plan was just approved and execution is about to start.');
  else if (input.closedTaskId) lines.push(`Task ${oneLine(input.closedTaskId, 64)} was just closed.`);
  if (input.boundary !== 'spec_done') {
    if (input.openTasks.length === 0) lines.push('Open tasks: none.');
    else {
      lines.push('Open tasks:');
      for (const t of input.openTasks) lines.push(`- ${oneLine(t.id, 64)} [${oneLine(t.column, 32)}] ${oneLine(t.title)}`);
    }
  }
  if (input.branch) lines.push(`Branch: ${oneLine(input.branch)}`);
  if (input.head) lines.push(`HEAD: ${input.head.slice(0, 8)}`);
  if (input.contextPercent !== null) lines.push(`Context fill when this was saved: ${Math.round(input.contextPercent)}%.`);
  return lines.join('\n');
}

/** The first message of a fresh session that resumes from a checkpoint. No transcript travels. */
export function buildFreshSessionPrompt(brief: string): string {
  return (
    'This is a fresh session: the previous one reached a natural cut point and its context was set aside on purpose. ' +
    'Resume the work from the project state, not from memory of a conversation.\n\n' +
    `${brief}\n\n` +
    'How to resume: call `kanban_list` for the spec and its open tasks, `mem_context` for what was decided, ' +
    'and read `git log` on this branch to see what already landed. Do not redo tasks that are done. ' +
    'Then continue with the next open task, or tell me if nothing is left.'
  );
}

/** What main tells the renderer when it suggests a clean cut. */
export interface CheckpointSuggestion {
  checkpointId: string;
  /** The workspace-relative project name (the renderer's own key). */
  project: string;
  boundary: CheckpointBoundary;
  contextPercent: number | null;
  specId: string;
  taskId?: string;
  /** What was saved in memory; the fresh session starts from it. */
  brief: string;
}

/** The answer to "should the plan card offer a fresh session?". */
export interface CheckpointPlanDecision {
  suggest: boolean;
  contextPercent: number | null;
}

/**
 * Context fill (0..100) from a session's stats, or null when the agent did not
 * report both the tokens and the window. Never a guess.
 */
export function contextPercentOf(stats: { contextTokens?: number; contextWindow?: number } | null | undefined): number | null {
  const tokens = stats?.contextTokens;
  const window = stats?.contextWindow;
  if (typeof tokens !== 'number' || typeof window !== 'number') return null;
  if (!Number.isFinite(tokens) || !Number.isFinite(window) || window <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((tokens / window) * 100)));
}
