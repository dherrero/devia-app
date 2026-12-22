import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getImpact } from '../graph/traversal';
import { resolveReferences } from './resolver';
import { createHarness, type Harness } from './test-support';

// Symbol-level import edges (S-44 CG-M5): a named import links the IMPORTING FILE to the declared
// symbol (through any chain of re-exports), so impact stops listing every importer of the file.

let h: Harness;
beforeEach(() => {
  h = createHarness();
});
afterEach(() => h.close());

const impactFiles = (file: string, qname: string): string[] =>
  (getImpact(h.q, h.sym(file, qname).id, { depth: 2 })?.files ?? []).filter((f) => f !== file).sort();

describe('impact follows named imports, not every importer of the file', () => {
  it('named import links the importing file to the declared symbol', async () => {
    await h.addFiles({
      'src/m.ts': 'export function A() {}\nexport function B() {}\n',
      'src/u.ts': "import { A } from './m';\nexport const x = A;\n",
      'src/v.ts': "import { B } from './m';\nexport const y = B;\n",
    });
    resolveReferences(h.q, h.root);
    expect(impactFiles('src/m.ts', 'A')).toEqual(['src/u.ts']);
    expect(impactFiles('src/m.ts', 'B')).toEqual(['src/v.ts']);
  });

  it('import through a barrel reaches the declaration', async () => {
    await h.addFiles({
      'src/ports/x.ts': 'export interface X { a: number }\n',
      'src/ports/y.ts': 'export interface Y { b: number }\n',
      'src/ports/index.ts': "export type { X } from './x';\nexport type { Y } from './y';\n",
      'src/f.ts': "import type { X } from './ports';\nexport const f: X = { a: 1 };\n",
      'src/g.ts': "import type { Y } from './ports';\nexport const g: Y = { b: 1 };\n",
    });
    resolveReferences(h.q, h.root);
    const files = impactFiles('src/ports/x.ts', 'X');
    expect(files).toContain('src/f.ts');
    expect(files).not.toContain('src/g.ts');
  });

  it('aliased import', async () => {
    await h.addFiles({
      'src/m.ts': 'export function A() {}\nexport function B() {}\n',
      'src/u.ts': "import { A as Z } from './m';\nexport const x = Z;\n",
      'src/v.ts': "import { B } from './m';\nexport const y = B;\n",
    });
    resolveReferences(h.q, h.root);
    expect(impactFiles('src/m.ts', 'A')).toEqual(['src/u.ts']);
  });

  it('namespace import keeps file-level behaviour', async () => {
    await h.addFiles({
      'src/m.ts': 'export function A() {}\nexport function B() {}\n',
      'src/n.ts': "import * as ns from './m';\nexport const x = ns.A;\n",
      'src/v.ts': "import { B } from './m';\nexport const y = B;\n",
    });
    resolveReferences(h.q, h.root);
    expect(impactFiles('src/m.ts', 'A')).toContain('src/n.ts');
    expect(impactFiles('src/m.ts', 'A')).not.toContain('src/v.ts');
  });

  it('re-export chain of two barrels', async () => {
    await h.addFiles({
      'src/a/x.ts': 'export function X() {}\nexport function Q() {}\n',
      'src/a/index.ts': "export { X, Q } from './x';\n",
      'src/index.ts': "export { X, Q } from './a';\n",
      'src/f.ts': "import { X } from './index';\nexport const f = X;\n",
      'src/g.ts': "import { Q } from './index';\nexport const g = Q;\n",
    });
    resolveReferences(h.q, h.root);
    const files = impactFiles('src/a/x.ts', 'X');
    expect(files).toContain('src/f.ts');
    expect(files).not.toContain('src/g.ts');
  });
});
