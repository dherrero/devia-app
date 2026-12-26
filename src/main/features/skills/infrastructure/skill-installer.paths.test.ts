import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { SkillInstaller } from './skill-installer';
import type { SkillCache } from './skill-cache';
import type { SkillDiscoverer } from './skill-discoverer';

describe('SkillInstaller paths (S-108 Z2-3, Z2-5)', () => {
  let tmp: string;
  let project: string;
  let skills: string;

  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  beforeEach(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'inst-paths-')));
    project = path.join(tmp, 'project');
    skills = path.join(project, '.claude', 'skills');
    write(path.join(project, 'package.json'), '{}');
    write(path.join(tmp, 'source', 'good', 'SKILL.md'), '---\nname: good\n---\nHi.');
    fs.mkdirSync(skills, { recursive: true });
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const installer = (): SkillInstaller => {
    const cache = {
      keyFor: () => 'k',
      root: () => path.join(tmp, 'cache'),
      ensure: (src: string, key: string, name: string) => {
        const dst = path.join(tmp, 'cache', key, name);
        fs.cpSync(src, dst, { recursive: true });
        return dst;
      },
    } as unknown as SkillCache;
    const discoverer = { pathFor: () => path.join(tmp, 'source'), release: () => true } as unknown as SkillDiscoverer;
    return new SkillInstaller(discoverer, cache);
  };
  const install = () => installer().install({
    project, source: 'x', discoveryId: 'd', agents: ['claude'], scope: 'project', skillNames: ['good'],
  });

  it.each(['..', '.', '../..', '../../package.json', 'a/b', 'a\\b'])('removes nothing for the name "%s"', async (skillName) => {
    write(path.join(skills, 'mine', 'SKILL.md'), 'x');

    const result = await installer().remove({ project, skillName, agent: 'claude', scope: 'project' });

    expect(result.ok).toBe(false);
    expect(fs.existsSync(path.join(project, 'package.json'))).toBe(true);
    expect(fs.existsSync(path.join(skills, 'mine', 'SKILL.md'))).toBe(true);
  });

  it('does not replace a folder Devia did not create', async () => {
    write(path.join(skills, 'good', 'SKILL.md'), 'hand written');

    const result = await install();

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(path.join(skills, 'good', 'SKILL.md'), 'utf8')).toBe('hand written');
  });

  it('re-installs over its own link', async () => {
    expect((await install()).ok).toBe(true);
    expect((await install()).ok).toBe(true);
    expect(fs.lstatSync(path.join(skills, 'good')).isSymbolicLink()).toBe(true);
  });
});

describe('SkillInstaller through a linked skills folder', () => {
  let tmp: string;
  beforeEach(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'inst-link-'))); });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('removes nothing outside the project', async () => {
    const outside = path.join(tmp, 'mine', 'keep');
    const project = path.join(tmp, 'project');
    fs.mkdirSync(outside, { recursive: true });
    fs.mkdirSync(path.join(project, '.claude'), { recursive: true });
    fs.symlinkSync(path.dirname(outside), path.join(project, '.claude', 'skills'), 'dir');
    const installer = new SkillInstaller({} as SkillDiscoverer, {} as SkillCache);

    const result = await installer.remove({ project, skillName: 'keep', agent: 'claude', scope: 'project' });

    expect(result.ok).toBe(false);
    expect(fs.existsSync(outside)).toBe(true);
  });
});
