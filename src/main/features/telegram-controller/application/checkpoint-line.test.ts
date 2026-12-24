import { describe, expect, it } from 'vitest';

import { checkpointLine } from './checkpoint-line';
import { testTranslator } from '../../../shared/i18n/testing';

const { t } = testTranslator();

describe('checkpointLine (S-70)', () => {
  it('a closed task names the task and the context fill', () => {
    const line = checkpointLine({ boundary: 'task_closed', taskId: 'T-12', specId: 'S-9', contextPercent: 62 }, t);
    expect(line).toContain('T-12');
    expect(line).toContain('62 %');
    expect(line).toMatch(/sesión nueva/);
  });

  it('a finished spec names the spec and needs no percentage', () => {
    const line = checkpointLine({ boundary: 'spec_done', specId: 'S-9', contextPercent: null }, t);
    expect(line).toContain('S-9');
    expect(line).not.toMatch(/\d+ ?%/);
  });

  it('a closed task with an unknown context still reads well (no "null", no "NaN")', () => {
    const line = checkpointLine({ boundary: 'task_closed', taskId: 'T-12', specId: 'S-9', contextPercent: null }, t);
    expect(line).not.toMatch(/null|undefined|NaN/);
  });

  it('is one line and mentions no button, because Telegram has none', () => {
    for (const line of [
      checkpointLine({ boundary: 'task_closed', taskId: 'T-1', specId: 'S-1', contextPercent: 70 }, t),
      checkpointLine({ boundary: 'spec_done', specId: 'S-1', contextPercent: 70 }, t),
    ]) {
      expect(line).not.toContain('\n');
      expect(line).not.toMatch(/bot[oó]n/i);
    }
  });
});
