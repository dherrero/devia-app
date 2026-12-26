import { describe, it, expect } from 'vitest';
import { writableModelCache } from './model-cache';

describe('writableModelCache', () => {
  it('moves the model cache out of the read-only archive of a packaged app', () => {
    expect(writableModelCache('/Applications/Devia.app/Contents/Resources/app.asar/node_modules/@xenova/transformers/.cache/', '/h/.devia-app'))
      .toBe('/h/.devia-app/models');
  });

  it('leaves a writable cache where it is, so a model is not downloaded again', () => {
    expect(writableModelCache('/repo/node_modules/@xenova/transformers/.cache/', '/h/.devia-app'))
      .toBe('/repo/node_modules/@xenova/transformers/.cache/');
  });
});
