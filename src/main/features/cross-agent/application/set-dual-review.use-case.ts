import type { ProjectRegistry, StateStore } from '../../../shared/ports';
import {
  DEFAULT_DUAL_REVIEW,
  sanitizeDualReview,
  type DualReviewMode,
  type ProjectDualReview,
} from '../../../../shared/domain/dual-review';

export type SetDualReviewResult =
  | { accepted: true; value: ProjectDualReview }
  | { accepted: false; reason: string };

const MODES: readonly DualReviewMode[] = ['off', 'sensitive', 'always'];

/**
 * Saves a project's dual-review setting (S-69). The value crosses IPC: nothing
 * is trusted. `null` restores the default. Reviewers must be known CLI agents
 * and two fixed reviewers must be different.
 */
export class SetDualReviewUseCase {
  constructor(private readonly deps: {
    agents: { get(id: string): { providerType?: string | undefined } | null | undefined };
    projects: Pick<ProjectRegistry, 'getOrCreate'>;
    state: StateStore;
  }) {}

  execute(projectPath: string, value: ProjectDualReview | null): SetDualReviewResult {
    if (typeof projectPath !== 'string' || projectPath.length === 0) {
      return { accepted: false, reason: 'INVALID_PROJECT' };
    }
    let clean: ProjectDualReview;
    if (value === null) {
      clean = { ...DEFAULT_DUAL_REVIEW };
    } else {
      if (typeof value !== 'object' || Array.isArray(value) || !MODES.includes(value.mode)) {
        return { accepted: false, reason: 'INVALID_MODE' };
      }
      const reviewers = value.reviewers ?? [];
      if (!Array.isArray(reviewers) || reviewers.length > 2 || new Set(reviewers).size !== reviewers.length) {
        return { accepted: false, reason: 'INVALID_REVIEWERS' };
      }
      for (const id of reviewers) {
        if (typeof id !== 'string' || id.length === 0) return { accepted: false, reason: 'INVALID_REVIEWERS' };
        const def = this.deps.agents.get(id);
        if (!def) return { accepted: false, reason: `Unknown agent id "${id}".` };
        if ((def.providerType ?? 'cli') !== 'cli') {
          return { accepted: false, reason: `"${id}" is a ${def.providerType} provider: it cannot run instructions.` };
        }
      }
      clean = sanitizeDualReview(value);
    }
    this.deps.projects.getOrCreate(projectPath).dualReview = clean;
    this.deps.state.save();
    return { accepted: true, value: clean };
  }
}
