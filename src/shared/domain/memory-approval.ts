import type { MemoryObservationType, MemoryScope } from './memory';

/**
 * What an agent saves with `mem_save` waits here until the user approves it
 * (S-73). Pure types and rules, safe for main and renderer.
 */
export interface PendingProposal {
  /** `prop-<n>`; ids only grow, a removed id is never reused. */
  id: string;
  scope: MemoryScope;
  type: MemoryObservationType;
  title: string;
  content: string;
  project?: string;
  topicKey?: string;
  agentId?: string;
  sessionId?: string;
  createdAt: number;
}

export const PENDING_CAPS = { maxPerScope: 200, maxTitle: 200, maxContent: 8192 } as const;

const TYPES: ReadonlySet<string> = new Set(['decision', 'architecture', 'bugfix', 'pattern', 'config', 'discovery', 'learning', 'manual']);
const MAX_SHORT = 200;

export interface ProposalInput {
  scope: MemoryScope;
  type?: unknown;
  title: unknown;
  content?: unknown;
  project?: unknown;
  topicKey?: unknown;
  agentId?: unknown;
  sessionId?: unknown;
}

export type NormalizedProposal = Omit<PendingProposal, 'id' | 'createdAt'>;

/** One line of plain text: control, bidirectional and invisible characters become spaces. */
function flatten(text: string): string {
  const out = Array.from(text, (c) => {
    const n = c.charCodeAt(0);
    const hidden = n < 32 || (n >= 127 && n <= 159) || (n >= 0x200b && n <= 0x200f) || (n >= 0x2028 && n <= 0x202e) || (n >= 0x2060 && n <= 0x2069) || n === 0xfeff;
    return hidden ? ' ' : c;
  }).join('');
  return out.replace(/\s+/g, ' ').trim();
}

function short(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const v = flatten(value).slice(0, MAX_SHORT);
  return v === '' ? undefined : v;
}

export function normalizeProposalInput(raw: ProposalInput): { ok: true; value: NormalizedProposal } | { ok: false; reason: 'empty-title' | 'too-long' } {
  const rawTitle = typeof raw.title === 'string' ? raw.title : '';
  if (rawTitle.length > PENDING_CAPS.maxTitle) return { ok: false, reason: 'too-long' };
  const title = flatten(rawTitle);
  if (title === '') return { ok: false, reason: 'empty-title' };
  const content = typeof raw.content === 'string' ? raw.content : '';
  if (content.length > PENDING_CAPS.maxContent) return { ok: false, reason: 'too-long' };
  const type = (typeof raw.type === 'string' && TYPES.has(raw.type) ? raw.type : 'manual') as MemoryObservationType;
  const project = short(raw.project);
  const topicKey = short(raw.topicKey);
  const agentId = short(raw.agentId);
  const sessionId = short(raw.sessionId);
  return {
    ok: true,
    value: {
      scope: raw.scope === 'personal' ? 'personal' : 'project',
      type, title, content,
      ...(project !== undefined && { project }),
      ...(topicKey !== undefined && { topicKey }),
      ...(agentId !== undefined && { agentId }),
      ...(sessionId !== undefined && { sessionId }),
    },
  };
}

/**
 * The approval gate of the `devia-memory` server. It is OFF only for an
 * explicit `--require-approval 0`: a missing or unreadable flag keeps it on.
 */
export function parseRequireApprovalFlag(argv: readonly string[]): boolean {
  const i = argv.indexOf('--require-approval');
  return !(i >= 0 && argv[i + 1] === '0');
}

/** A pending proposal as the user reviews it (S-73). */
export interface MemoryPendingView extends PendingProposal {
  /** The live observation that approving this proposal would replace (same topic key). */
  replaces?: { id: string; title: string };
}

export interface MemoryApproveResult {
  approved: string[];
  /** Ids that were no longer pending (decided elsewhere). */
  missing: string[];
  /** Ids whose edit was refused (empty or over the caps); they stay pending. */
  refused: string[];
}
