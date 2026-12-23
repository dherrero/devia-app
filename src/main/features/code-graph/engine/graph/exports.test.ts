import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveReferences } from '../resolution/resolver';
import { createHarness, type Harness } from '../resolution/test-support';
import { getExports } from './exports';

let h: Harness;
beforeEach(() => {
  h = createHarness();
});
afterEach(() => h.close());

describe('getExports', () => {
  it('lists declared and re-exported symbols', async () => {
    await h.addFiles({
      'src/svc.ts': 'export class QueueService {}\n',
      'src/ports.ts': 'export interface InstructionDispatcher {}\n',
      'src/index.ts':
        "export interface QueueFeatureDeps {}\nexport function buildQueueFeature() {}\nexport { QueueService } from './svc';\nexport type { InstructionDispatcher } from './ports';\nfunction hidden() {}\n",
    });
    resolveReferences(h.q, h.root);
    const r = getExports(h.q, 'src/index.ts') ?? [];
    expect(r.map((e) => e.name)).toEqual(['QueueFeatureDeps', 'buildQueueFeature', 'QueueService', 'InstructionDispatcher']);
    expect(r.map((e) => e.reexportedFrom)).toEqual([undefined, undefined, './svc', './ports']);
    expect(r[2]?.kind).toBe('class');
  });

  it('export star is listed as a star', async () => {
    await h.addFiles({ 'src/a.ts': 'export const a = 1;\n', 'src/index.ts': "export * from './a';\n" });
    const r = getExports(h.q, 'src/index.ts') ?? [];
    expect(r.map((e) => [e.name, e.reexportedFrom])).toEqual([['*', './a']]);
  });

  it('default export', async () => {
    await h.addFiles({ 'src/d.ts': 'export default function main() {}\n' });
    const r = getExports(h.q, 'src/d.ts') ?? [];
    expect(r.map((e) => e.name)).toContain('main');
  });

  it('non-exported symbols are omitted', async () => {
    await h.addFiles({ 'src/p.ts': 'function priv() {}\nexport function pub() {}\n' });
    expect((getExports(h.q, 'src/p.ts') ?? []).map((e) => e.name)).toEqual(['pub']);
  });

  it('includeInternal also lists module-private top-level declarations, marked internal', async () => {
    await h.addFiles({
      'src/p.ts': 'function priv(local: number) {\n  const inner = local;\n  return inner;\n}\nconst CONST_PRIV = 1;\nclass Hidden { method() {} }\nexport function pub() {}\n',
    });
    const r = getExports(h.q, 'src/p.ts', { includeInternal: true }) ?? [];
    expect(r.map((e) => [e.name, e.internal === true])).toEqual([
      ['priv', true],
      ['CONST_PRIV', true],
      ['Hidden', true],
      ['pub', false],
    ]);
  });

  it('unknown file returns undefined', () => {
    expect(getExports(h.q, 'src/none.ts')).toBeUndefined();
  });
});
