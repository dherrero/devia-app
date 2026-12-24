import { describe, expect, it } from 'vitest';

import { guardLine } from './guard-line';
import { testTranslator } from '../../../shared/i18n/testing';

const { t } = testTranslator();

const base = { ruleId: 'force-push', tool: 'Bash', description: 'A git push with --force or -f (not --force-with-lease)' };

describe('guardLine', () => {
  it('a warning is one line with the rule and what it means', () => {
    const line = guardLine({ ...base, action: 'warn' }, t);
    expect(line).not.toContain('\n');
    expect(line).toContain('force-push');
    expect(line).toContain('Bash');
    expect(line).toMatch(/aviso|ojo/i);
  });

  it('a stop says the run was stopped and that the call may already have run', () => {
    const line = guardLine({ ...base, action: 'stop' }, t);
    expect(line).toMatch(/detenid/i);
    expect(line).toMatch(/ya se había emitido|pudo ejecutarse/i);
  });

  it('keeps Telegram formatting characters out of text a project file wrote', () => {
    const line = guardLine({ action: 'warn', ruleId: 'my_rule', tool: 'Bash', description: 'Do *not* [click](http://x) `this`\nnow' }, t);
    expect(line).not.toMatch(/[_*[\]`]/);
    expect(line).not.toContain('\n');
  });

  it('caps a very long description', () => {
    expect(guardLine({ ...base, action: 'warn', description: 'x'.repeat(5000) }, t).length).toBeLessThan(500);
  });
});
