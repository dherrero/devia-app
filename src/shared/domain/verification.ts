export type VerificationMode = 'warn' | 'block';

export interface VerificationCommand {
  id: string;
  label: string;
  command: string;
  args: string[];
}

export interface ProjectVerification {
  mode: VerificationMode;
  commands: VerificationCommand[];
}

/** Keyed by the project's base checkout path. */
export interface VerificationConfig {
  projects: Record<string, ProjectVerification>;
}

export interface VerificationResultEntry {
  id: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  outputDigest: string;
  tail: string;
  logPath: string;
}

export interface VerificationReceipt {
  taskId: string;
  commit: string;
  checkedAt: string;
  passed: boolean;
  results: VerificationResultEntry[];
}

export type VerificationStatus = 'verified' | 'unverified' | 'failed';

export type CloseVerdict =
  | { allow: true; status: VerificationStatus | 'not_configured' }
  | { allow: false; reason: string };

function isCommand(raw: unknown): raw is VerificationCommand {
  if (!raw || typeof raw !== 'object') return false;
  const c = raw as Record<string, unknown>;
  return (
    typeof c['id'] === 'string' &&
    c['id'].length > 0 &&
    typeof c['label'] === 'string' &&
    typeof c['command'] === 'string' &&
    c['command'].trim().length > 0 &&
    Array.isArray(c['args']) &&
    c['args'].every((a) => typeof a === 'string')
  );
}

/** A config that is wrong in any way is ignored whole: never run half of it. */
export function parseProjectVerification(raw: unknown): ProjectVerification | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (r['mode'] !== 'warn' && r['mode'] !== 'block') return undefined;
  if (!Array.isArray(r['commands']) || !r['commands'].every(isCommand)) return undefined;
  const commands = (r['commands'] as VerificationCommand[]).map((c) => ({
    id: c.id,
    label: c.label,
    command: c.command,
    args: [...c.args],
  }));
  if (new Set(commands.map((c) => c.id)).size !== commands.length) return undefined;
  return { mode: r['mode'], commands };
}

export function decideClose(
  cfg: ProjectVerification | undefined,
  receipt: VerificationReceipt | undefined,
  head: string | undefined,
): CloseVerdict {
  if (!cfg || cfg.commands.length === 0) return { allow: true, status: 'not_configured' };
  const current = receipt !== undefined && head !== undefined && receipt.commit === head;
  const status: VerificationStatus = !current ? 'unverified' : receipt.passed ? 'verified' : 'failed';
  if (cfg.mode === 'block' && status !== 'verified') {
    return {
      allow: false,
      reason:
        'This project requires a passing verification for the current commit. ' +
        'Run kanban_verify_task for this task first, fix any failure, then close it.',
    };
  }
  return { allow: true, status };
}
