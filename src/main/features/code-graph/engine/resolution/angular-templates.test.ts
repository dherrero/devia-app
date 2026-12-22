import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAffected } from '../graph/affected';
import { getImpact } from '../graph/traversal';
import { languageForPath } from '../extraction/grammars';
import { isTestFile } from '../discovery/test-detection';
import { resolveReferences } from './resolver';
import { createHarness, type Harness } from './test-support';

let h: Harness;
beforeEach(() => {
  h = createHarness();
});
afterEach(() => h.close());

async function index(files: Record<string, string>): Promise<void> {
  await h.addFiles(files);
  for (const rel of Object.keys(files)) {
    const language = languageForPath(rel);
    if (language) h.q.upsertFile({ path: rel, contentHash: 'h', language, size: 1, modifiedAt: 1, indexedAt: 1, nodeCount: 0, generated: false, isTest: isTestFile(rel, language) });
  }
  await resolveReferences(h.q, h.root);
}

const COMPONENTS = {
  'src/a.component.ts': "@Component({ selector: 'ds-a', templateUrl: './a.component.html' })\nexport class A {}\n",
  'src/a.component.html': '<p>a</p>\n',
  'src/b.component.ts': "@Component({ selector: 'ds-b', templateUrl: './b.component.html' })\nexport class B {}\n",
  'src/b.component.html': '<section>\n  <ds-a></ds-a>\n</section>\n',
};

describe('Angular templates (CG-M4a)', () => {
  it('links a template to the component it uses and to its own class', async () => {
    await index(COMPONENTS);
    const a = h.sym('src/a.component.ts', 'A');
    const impact = getImpact(h.q, a.id, { depth: 3 });
    expect(impact?.byDepth.find((l) => l.depth === 1)?.nodes.map((n) => n.filePath)).toContain('src/b.component.html');
    expect(impact?.byDepth.find((l) => l.depth === 2)?.nodes.map((n) => n.filePath)).toContain('src/b.component.ts');
  });

  it('getAffected of a component reaches the components that use it', async () => {
    await index(COMPONENTS);
    const r = getAffected(h.q, ['src/a.component.ts'], { depth: 3 });
    expect(r.files).toContain('src/b.component.ts');
    expect(r.files).toContain('src/b.component.html');
  });

  it('selector ambiguous gives no edge', async () => {
    await index({
      ...COMPONENTS,
      'src/a2.component.ts': "@Component({ selector: 'ds-a', template: '' })\nexport class A2 {}\n",
    });
    const impact = getImpact(h.q, h.sym('src/a.component.ts', 'A').id, { depth: 1 });
    expect(impact?.files).not.toContain('src/b.component.html');
  });

  it('attribute selectors resolve', async () => {
    await index({
      'src/t.directive.ts': "@Directive({ selector: '[appTip]' })\nexport class Tip {}\n",
      'src/c.component.html': '<button appTip>x</button>\n',
    });
    const impact = getImpact(h.q, h.sym('src/t.directive.ts', 'Tip').id, { depth: 1 });
    expect(impact?.files).toContain('src/c.component.html');
  });

  it('html files outside *.component.html are not indexed', () => {
    expect(languageForPath('src/index.html')).toBeUndefined();
    expect(languageForPath('docs/landing.html')).toBeUndefined();
    expect(languageForPath('src/app/x.component.html')).toBe('html');
  });
});
