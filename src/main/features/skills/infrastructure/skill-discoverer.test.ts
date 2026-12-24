import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { SkillDiscoverer } from './skill-discoverer';
import { skillNameError } from '../../../../shared/domain/skill';

describe('skillNameError (T-693)', () => {
  it.each(['qa-skill', 'a', 'my.skill_2', '0day', 'Frontend-Design'])('accepts %s', (n) => expect(skillNameError(n, (key) => key)).toBeNull());
  it.each(['[esto no es yaml valido', 'Has Spaces', 'Code Review', '-lead', '.hidden', '../x', 'a/b', ''])('rejects %j', (n) => {
    expect(skillNameError(n, (key) => key)).not.toBeNull();
  });
});

describe('SkillDiscoverer flags invalid skills (T-693)', () => {
  it('lists a skill with a broken frontmatter name as invalid and the good one as valid', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devia-skills-'));
    try {
      fs.mkdirSync(path.join(root, 'qa-skill'));
      fs.writeFileSync(path.join(root, 'qa-skill', 'SKILL.md'), '---\nname: qa-skill\ndescription: ok\n---\nbody\n');
      fs.mkdirSync(path.join(root, 'skill-roto'));
      fs.writeFileSync(path.join(root, 'skill-roto', 'SKILL.md'), '---\nname: [esto no es yaml valido\ndescription\n---\nbody\n');

      const d = new SkillDiscoverer();
      const result = await d.discover({ source: root });
      d.dispose();

      expect(result.ok).toBe(true);
      const byName = new Map(result.skills.map((s) => [s.name, s]));
      expect(byName.get('qa-skill')?.invalid).toBeUndefined();
      const broken = result.skills.find((s) => s.invalid !== undefined);
      expect(broken).toBeDefined();
      expect(broken?.invalid).toMatch(/no válido/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
