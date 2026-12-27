import { describe, expect, it } from 'vitest';

import { buildOptimizeInstructionsPrompt } from './agent-instructions-prompt';

describe('buildOptimizeInstructionsPrompt', () => {
  it('names the file, the docs folder, the index and forbids summarizing and committing', () => {
    const prompt = buildOptimizeInstructionsPrompt('CLAUDE.md', 'es');
    expect(prompt).toContain('`CLAUDE.md`');
    expect(prompt).toContain('`docs/`');
    expect(prompt).toContain('index');
    expect(prompt).toContain('Do not summarize');
    expect(prompt).toContain('Never overwrite');
    expect(prompt).toContain('Do not commit');
    expect(prompt).toContain('40,000');
    expect(prompt).toContain('"es"');
  });
});
