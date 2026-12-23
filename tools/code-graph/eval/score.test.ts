import { describe, expect, it } from 'vitest';
import { score } from './score';

describe('score', () => {
  it('exact match gives f1 1', () => {
    expect(score(['a', 'b'], ['b', 'a']).f1).toBe(1);
  });
  it('one missing of four gives recall 0.75', () => {
    const s = score(['a', 'b', 'c', 'd'], ['a', 'b', 'c']);
    expect(s.recall).toBe(0.75);
    expect(s.precision).toBe(1);
    expect(s.fn).toBe(1);
  });
  it('extra item lowers precision only', () => {
    const s = score(['a', 'b'], ['a', 'b', 'x']);
    expect(s.recall).toBe(1);
    expect(s.precision).toBeCloseTo(2 / 3);
    expect(s.fp).toBe(1);
  });
  it('both empty gives f1 1', () => {
    expect(score([], []).f1).toBe(1);
  });
  it('expected empty and actual non-empty gives precision 0 and f1 0', () => {
    const s = score([], ['x']);
    expect(s.precision).toBe(0);
    expect(s.f1).toBe(0);
  });
  it('duplicates and ./ prefixes are ignored', () => {
    expect(score(['src/a.ts'], ['./src/a.ts', 'src\\a.ts', 'src/a.ts']).f1).toBe(1);
  });
});
