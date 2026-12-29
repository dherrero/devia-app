import { computed, inject, Injectable, signal } from '@angular/core';

import { MAIN_AGENT, WORKER_ROLES, type WorkerRole } from '../../../../../shared/domain/cross-agent';
import type { DualReviewMode, ProjectDualReview } from '../../../../../shared/domain/dual-review';
import { minimalBlocks, type WorkerContextBlocks, type WorkerRoles } from '../../../../../shared/domain/worker-context';
import { ElectronApiService } from '../../../core/services/electron-api.service';

/** Edits one role or field and must be idempotent: it is replayed over whatever is stored at save time. */
export type RolesChange = (value: WorkerRoles) => WorkerRoles;

export interface DualDraft {
  mode: DualReviewMode;
  /** Slot 0 and 1; an empty string is "automatic". */
  slots: [string, string];
}

export interface DraftFailure {
  section: 'worker_roles' | 'dual_review';
  reason: string;
}

export function withAgent(role: WorkerRole, agentId: string): RolesChange {
  return (value) => ({ ...value, agents: { ...value.agents, [role]: agentId } });
}

export function withBlocks(role: WorkerRole, edit: (blocks: WorkerContextBlocks) => Partial<WorkerContextBlocks>): RolesChange {
  return (value) => {
    const blocks = value.context[role]?.blocks ?? minimalBlocks(role);
    return {
      ...value,
      context: { ...value.context, [role]: { level: 'custom', blocks: { ...blocks, ...edit(blocks) } } },
    };
  };
}

export function withLevel(role: WorkerRole, level: string): RolesChange {
  if (level === 'custom') return withBlocks(role, () => ({}));
  return (value) => {
    const context = { ...value.context };
    if (level === 'minimal') context[role] = { level };
    else delete context[role];
    return { ...value, context };
  };
}

interface RolesEntry {
  stored: WorkerRoles;
  changes: RolesChange[];
}

interface DualEntry {
  stored: DualDraft;
  draft: DualDraft | null;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const apply = (value: WorkerRoles, changes: RolesChange[]): WorkerRoles =>
  changes.reduce((current, change) => change(current), value);

function rolesKey({ agents, context }: WorkerRoles): string {
  return JSON.stringify(WORKER_ROLES.map((role) => {
    const blocks = context[role]?.blocks;
    return [
      agents[role] ?? MAIN_AGENT,
      context[role]?.level ?? 'full',
      blocks && Object.entries(blocks)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => [key, Array.isArray(value) ? [...value].sort() : value]),
    ];
  }));
}

const dualValue = ({ mode, slots }: DualDraft): ProjectDualReview => {
  const reviewers = slots.filter((id) => id !== '');
  return { mode, ...(reviewers.length > 0 && { reviewers }) };
};

const dualKey = (value: DualDraft): string => JSON.stringify(dualValue(value));

/**
 * Per-project settings edited in the Settings dialog and written by its Save
 * button. Provided by the dialog, so closing it discards them and they survive
 * the tab switches that destroy the sections.
 */
@Injectable()
export class ProjectDrafts {
  private readonly api = inject(ElectronApiService);
  private readonly rolesByProject = signal<Record<string, RolesEntry>>({});
  private readonly dualByProject = signal<Record<string, DualEntry>>({});

  readonly dirty = computed(() =>
    Object.values(this.rolesByProject()).some((e) => e.changes.length > 0)
    || Object.values(this.dualByProject()).some((e) => e.draft !== null));

  roles(project: string): WorkerRoles | null {
    const entry = this.rolesByProject()[project];
    return entry ? apply(entry.stored, entry.changes) : null;
  }

  loadRoles(project: string, stored: WorkerRoles): void {
    this.putRoles(project, { stored, changes: this.rolesByProject()[project]?.changes ?? [] });
  }

  editRoles(project: string, change: RolesChange): void {
    const entry = this.rolesByProject()[project];
    if (!entry) return;
    const changes = [...entry.changes, change];
    const unchanged = rolesKey(apply(entry.stored, changes)) === rolesKey(entry.stored);
    this.putRoles(project, { ...entry, changes: unchanged ? [] : changes });
  }

  dual(project: string): DualDraft | null {
    const entry = this.dualByProject()[project];
    return entry ? entry.draft ?? entry.stored : null;
  }

  loadDual(project: string, value: ProjectDualReview): void {
    const [a = '', b = ''] = value.reviewers ?? [];
    const stored: DualDraft = { mode: value.mode, slots: [a, b] };
    this.putDual(project, { stored, draft: this.dualByProject()[project]?.draft ?? null });
  }

  editDual(project: string, draft: DualDraft): void {
    const entry = this.dualByProject()[project];
    if (!entry) return;
    this.putDual(project, { ...entry, draft: dualKey(draft) === dualKey(entry.stored) ? null : draft });
  }

  /** Writes every edited project; stops at the first failure, leaving what was not written as a draft. */
  async commit(): Promise<DraftFailure | null> {
    for (const [project, entry] of Object.entries(this.rolesByProject())) {
      if (entry.changes.length === 0) continue;
      try {
        // The bridge takes the whole map and others write it too (assign card, Telegram).
        const { agents, context } = await this.api.getWorkerRoles(project);
        const value = apply({ agents, context }, entry.changes);
        const result = await this.api.setWorkerRoles(project, value);
        if (!result.ok) return { section: 'worker_roles', reason: result.error ?? '' };
        this.putRoles(project, { stored: value, changes: [] });
      } catch (error) {
        return { section: 'worker_roles', reason: message(error) };
      }
    }
    for (const [project, { draft }] of Object.entries(this.dualByProject())) {
      if (!draft) continue;
      try {
        const result = await this.api.setDualReview(project, dualValue(draft));
        if (!result.ok) return { section: 'dual_review', reason: '' };
        this.putDual(project, { stored: draft, draft: null });
      } catch (error) {
        return { section: 'dual_review', reason: message(error) };
      }
    }
    return null;
  }

  private putRoles(project: string, entry: RolesEntry): void {
    this.rolesByProject.update((all) => ({ ...all, [project]: entry }));
  }

  private putDual(project: string, entry: DualEntry): void {
    this.dualByProject.update((all) => ({ ...all, [project]: entry }));
  }
}
