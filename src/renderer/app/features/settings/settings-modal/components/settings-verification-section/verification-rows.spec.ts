import { describe, expect, it } from 'vitest';

import { configFromRows, rowsFromConfig } from './verification-rows';

describe('verification rows', () => {
  it('turns a stored config into editable rows and back', () => {
    const cfg = { mode: 'block' as const, commands: [{ id: 'test', label: 'Tests', command: 'npm', args: ['run', 'test:main'] }] };
    const { mode, rows } = rowsFromConfig(cfg);
    expect(mode).toBe('block');
    expect(rows).toEqual([{ id: 'test', label: 'Tests', command: 'npm', argsText: 'run\ntest:main' }]);
    expect(configFromRows(mode, rows)).toEqual({ value: cfg });
  });

  it('defaults to warn with no rows', () => {
    expect(rowsFromConfig(null)).toEqual({ mode: 'warn', rows: [] });
  });

  it('no rows means no configuration', () => {
    expect(configFromRows('warn', [])).toEqual({ value: null });
    expect(configFromRows('warn', [{ id: '', label: '', command: '', argsText: '' }])).toEqual({ value: null });
  });

  it('builds ids from labels, keeps them unique, and puts one argument per line', () => {
    const res = configFromRows('warn', [
      { id: '', label: 'Type check', command: 'npm', argsText: 'run\n typecheck \n\n' },
      { id: '', label: 'Type check', command: 'npm', argsText: '' },
    ]);
    expect(res.value?.commands.map((c) => c.id)).toEqual(['type-check', 'type-check-2']);
    expect(res.value?.commands[0]?.args).toEqual(['run', 'typecheck']);
  });

  it('refuses a row that has a label or arguments but no command', () => {
    expect(configFromRows('warn', [{ id: '', label: 'Tests', command: '  ', argsText: 'test' }])).toEqual({
      value: null,
      error: 'command_required',
    });
  });
});
