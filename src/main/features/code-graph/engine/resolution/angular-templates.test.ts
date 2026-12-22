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

  it('links a template expression to a signal member and through its type to a field', async () => {
    await index({
      'src/checkpoint.ts': 'export interface CheckpointSettings {\n  enabled: boolean;\n  thresholdPercent: number;\n}\n',
      'src/s.component.ts':
        "import { CheckpointSettings } from './checkpoint';\n@Component({ selector: 'ds-s', templateUrl: './s.component.html' })\nexport class S {\n  readonly checkpoint = model<CheckpointSettings>({ enabled: true, thresholdPercent: 1 });\n  setCheckpoint(p: unknown): void {}\n}\n",
      'src/s.component.html':
        '@if (checkpoint().enabled) {\n  <input [ngModel]="checkpoint().thresholdPercent" (ngModelChange)="setCheckpoint({ thresholdPercent: $event })" />\n}\n',
    });
    const field = getImpact(h.q, h.sym('src/checkpoint.ts', 'CheckpointSettings.thresholdPercent').id, { depth: 1 });
    expect(field?.files).toContain('src/s.component.html');
    const member = getImpact(h.q, h.sym('src/s.component.ts', 'S.setCheckpoint').id, { depth: 1 });
    expect(member?.files).toContain('src/s.component.html');
  });

  it('a @for local shadows a member of the same name', async () => {
    await index({
      'src/l.component.ts':
        "@Component({ selector: 'ds-l', templateUrl: './l.component.html' })\nexport class L {\n  items = [1];\n  item = 1;\n}\n",
      'src/l.component.html': '@for (item of items; track item) {\n  {{ item }}\n}\n',
    });
    const item = getImpact(h.q, h.sym('src/l.component.ts', 'L.item').id, { depth: 1 });
    expect(item?.files).not.toContain('src/l.component.html');
    const items = getImpact(h.q, h.sym('src/l.component.ts', 'L.items').id, { depth: 1 });
    expect(items?.files).toContain('src/l.component.html');
  });

  it('a name that is not a member produces no edge', async () => {
    await index({
      'src/m.component.ts': "@Component({ selector: 'ds-m', templateUrl: './m.component.html' })\nexport class M {\n  real = 1;\n}\n",
      'src/m.component.html': '{{ ghost }} {{ real }}\n',
    });
    const refs = h.q.edgesFromMany([h.q.nodesInFile('src/m.component.html').find((n) => n.kind === 'file')!.id], ['references']);
    expect(refs).toHaveLength(1);
  });
});
