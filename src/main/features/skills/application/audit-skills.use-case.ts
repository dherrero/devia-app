import type { SkillAuditRequest, SkillAuditResult } from '../../../../shared/domain/skill';
import { skillNameError } from '../../../../shared/domain/skill';
import { auditSkillFiles } from '../../../../shared/domain/install-audit';
import { findSkillsByName } from '../infrastructure/skill-installer';
import { readSkillFiles } from '../infrastructure/skill-file-reader';
import { mainText } from '../../../shared/i18n/main-text';

const MAX_SKILLS = 200;

/**
 * Audits the skills of a discovery the user is about to install (S-72). It only
 * reads the clone Devia already made; the result carries ids, levels and
 * relative paths, never content. Install audits again: this is for showing.
 */
export class AuditSkillsUseCase {
  constructor(private readonly discoverer: { pathFor(id: string): string | null }) {}

  execute(req: SkillAuditRequest): SkillAuditResult {
    const fail = (error: string): SkillAuditResult => ({ ok: false, error, skills: [] });
    if (typeof req?.discoveryId !== 'string' || !Array.isArray(req.skills)) return fail(mainText('main.skills.badRequest'));
    const root = this.discoverer.pathFor(req.discoveryId);
    if (!root) return fail(mainText('main.skills.discoveryGone'));
    const names = req.skills.filter((n): n is string => typeof n === 'string').slice(0, MAX_SKILLS);
    if (names.some((n) => skillNameError(n, mainText) !== null)) return fail(mainText('main.skills.badName'));
    try {
      const found = findSkillsByName(root, names);
      return {
        ok: true,
        skills: names.map((name) => {
          const dir = found.get(name);
          return {
            name,
            findings: dir
              ? auditSkillFiles(readSkillFiles(dir), name)
              : [{ id: `skill:not-found:${name}`.slice(0, 200), ruleId: 'not-found', level: 'warn' as const, subject: 'skill' as const, where: name.slice(0, 120) }],
          };
        }),
      };
    } catch {
      return fail(mainText('main.skills.sourceAuditFailed'));
    }
  }
}
