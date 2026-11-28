import { describe, expect, it } from 'vitest';
import { isRealModel } from './model-name';

describe('isRealModel (T-671)', () => {
  it('rejects the CLI pseudo-model and empty values', () => {
    expect(isRealModel('<synthetic>')).toBe(false);
    expect(isRealModel('')).toBe(false);
    expect(isRealModel(undefined)).toBe(false);
    expect(isRealModel(null)).toBe(false);
  });
  it('accepts real model ids', () => {
    expect(isRealModel('claude-sonnet-5-5')).toBe(true);
  });
});
