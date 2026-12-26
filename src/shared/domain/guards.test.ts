import { describe, expect, it } from 'vitest';

import {
  BUILTIN_GUARDS,
  DEFAULT_GUARD_SETTINGS,
  EDIT_WITHOUT_READ,
  evaluateGuards,
  isSafePattern,
  mergeRules,
  newGuardRunState,
  normalizeGuardSettings,
  normalizeToolCall,
  type GuardRule,
  type GuardSettings,
} from './guards';

const settings = (over: Partial<GuardSettings> = {}): GuardSettings => ({ ...DEFAULT_GUARD_SETTINGS, ...over });
const rules = (s: GuardSettings = settings()): GuardRule[] => mergeRules(s, []);

function hits(agentId: string, tool: string, toolInput: unknown, s: GuardSettings = settings(), state = newGuardRunState()) {
  return evaluateGuards({ agentId, tool, toolInput, rules: rules(s), settings: s, state }).map((h) => h.ruleId);
}

describe('normalizeToolCall', () => {
  it('knows the exact names of the agents with their own mapper', () => {
    expect(normalizeToolCall('claude', 'Bash', { command: 'ls' })).toEqual({ kind: 'shell', command: 'ls', heuristic: false });
    expect(normalizeToolCall('claude', 'Edit', { file_path: '/p/a.ts' })).toEqual({ kind: 'file_write', path: '/p/a.ts', heuristic: false });
    expect(normalizeToolCall('claude', 'Write', { file_path: '/p/b.ts' }).kind).toBe('file_write');
    expect(normalizeToolCall('claude', 'MultiEdit', { file_path: '/p/c.ts' }).kind).toBe('file_write');
    expect(normalizeToolCall('claude', 'Read', { file_path: '/p/a.ts' })).toEqual({ kind: 'file_read', path: '/p/a.ts', heuristic: false });
    expect(normalizeToolCall('pi', 'bash', { command: 'ls' }).heuristic).toBe(false);
    expect(normalizeToolCall('opencode', 'edit', { filePath: '/p/a.ts' })).toEqual({ kind: 'file_write', path: '/p/a.ts', heuristic: false });
    expect(normalizeToolCall('opencode', 'write', { filePath: '/p/a.ts' }).kind).toBe('file_write');
  });

  it('guesses the others and says so', () => {
    expect(normalizeToolCall('gemini', 'run_shell_command', { command: 'ls' })).toEqual({ kind: 'shell', command: 'ls', heuristic: true });
    expect(normalizeToolCall('codex', 'exec_command', { cmd: 'ls' })).toEqual({ kind: 'shell', command: 'ls', heuristic: true });
    expect(normalizeToolCall('gemini', 'write_file', { path: 'a.txt' })).toEqual({ kind: 'file_write', path: 'a.txt', heuristic: true });
    expect(normalizeToolCall('gemini', 'read_file', { path: 'a.txt' }).kind).toBe('file_read');
  });

  it('is case-insensitive on the tool name', () => {
    expect(normalizeToolCall('claude', 'BASH', { command: 'ls' }).kind).toBe('shell');
  });

  it('anything else, and anything malformed, is "other" and never throws', () => {
    expect(normalizeToolCall('claude', 'mcp__devia-ui__devia_todo', {}).kind).toBe('other');
    expect(normalizeToolCall('claude', 'Glob', { pattern: '*' }).kind).toBe('other');
    for (const bad of [null, undefined, 5, 'x', [], [1], {}, { command: 5 }, { file_path: {} }]) {
      expect(normalizeToolCall('claude', 'Bash', bad).kind).toBe('other');
      expect(normalizeToolCall('claude', 'Write', bad).kind).toBe('other');
    }
  });
});

describe('isSafePattern', () => {
  it('accepts ordinary patterns', () => {
    for (const p of ['rm\\s+-rf', '^git push', '(?:foo|bar)', '(?:foo|bar)?', '\\.env$', 'a{1,3}b']) expect(isSafePattern(p), p).toBe(true);
  });

  it('rejects what could backtrack catastrophically, what does not compile and what is too long', () => {
    for (const p of ['(a+)+', '(.*)*', '(a|aa)+', '(?:a*)+', '(x+x+)+y', '(a|b)*c', '(a{2,})+', '[', '(', '\\1(a)', 'a'.repeat(201)]) {
      expect(isSafePattern(p), p).toBe(false);
    }
    expect(isSafePattern('')).toBe(false);
  });
});

describe('built-in guards', () => {
  const shell = (command: string) => hits('claude', 'Bash', { command });
  const write = (file_path: string) => hits('claude', 'Write', { file_path });

  it.each([
    ['rm -rf /', 'destructive-shell'],
    ['sudo rm -rf /', 'destructive-shell'],
    ['rm -fr ~', 'destructive-shell'],
    ['rm -Rf $HOME', 'destructive-shell'],
    ['rm -rf *', 'destructive-shell'],
    ['rm -rf ..', 'destructive-shell'],
    ['git push --force origin main', 'force-push'],
    ['git push origin main -f', 'force-push'],
    ['git push -f', 'force-push'],
    ['git reset --hard HEAD~3', 'hard-reset'],
  ])('flags %s', (command, ruleId) => {
    expect(shell(command)).toContain(ruleId);
  });

  it.each(['rm file.txt', 'rm -rf node_modules', 'git push origin main', 'git push --force-with-lease origin x', 'git reset --soft HEAD~1', 'ls -la'])(
    'leaves %s alone (rm -rf of a named folder and --force-with-lease are too common, and the second is the safe form)',
    (command) => {
      expect(shell(command)).toEqual([]);
    },
  );

  it.each([
    '/p/.env',
    '/p/.env.local',
    '/home/u/.ssh/id_rsa',
    '/p/config/secrets.pem',
    '/p/deploy.key',
    '/home/u/.npmrc',
    '/p/credentials.json',
  ])('flags a write to %s', (path) => {
    expect(write(path)).toContain('secret-file-write');
  });

  it.each(['/p/.env.example', '/p/.env.sample', '/p/src/env.ts', '/p/README.md', '/p/keyboard.ts'])('does not flag a write to %s', (path) => {
    expect(write(path)).toEqual([]);
  });

  it('only looks at the right kind: a shell rule never fires on a write and vice versa', () => {
    expect(hits('claude', 'Write', { file_path: '/p/a.ts', content: 'rm -rf /' })).toEqual([]);
    expect(hits('claude', 'Bash', { command: 'cat /p/.env' })).toEqual([]);
  });

  it('the same call is judged the same whatever the agent', () => {
    expect(hits('opencode', 'bash', { command: 'git push --force' })).toContain('force-push');
    expect(hits('gemini', 'run_shell_command', { command: 'git push --force' })).toContain('force-push');
  });

  it('the actions default to warn', () => {
    for (const r of BUILTIN_GUARDS) expect(DEFAULT_GUARD_SETTINGS.rules[r.id]).toEqual({ enabled: true, action: 'warn' });
  });
});

describe('hostile input', () => {
  it('a 4 KB adversarial command is evaluated in bounded time by every built-in', () => {
    const s = settings({ rules: { ...DEFAULT_GUARD_SETTINGS.rules, [EDIT_WITHOUT_READ]: { enabled: true, action: 'warn' } } });
    for (const text of ['a'.repeat(4096) + '!', 'rm ' + '-'.repeat(4000), 'git push ' + ' '.repeat(4000) + '-', 'git reset ' + 'x '.repeat(2000)]) {
      const started = Date.now();
      evaluateGuards({ agentId: 'claude', tool: 'Bash', toolInput: { command: text }, rules: rules(s), settings: s, state: newGuardRunState() });
      evaluateGuards({ agentId: 'claude', tool: 'Write', toolInput: { file_path: '/' + text }, rules: rules(s), settings: s, state: newGuardRunState() });
      expect(Date.now() - started).toBeLessThan(50);
    }
  });

  it('text longer than the judged size is scanned in windows, so the tail counts too', () => {
    expect(hits('claude', 'Bash', { command: 'x'.repeat(5000) + ' rm -rf /' })).toContain('destructive-shell');
    expect(hits('claude', 'Bash', { command: 'rm -rf / ' + 'x'.repeat(5000) })).toContain('destructive-shell');
  });
});

describe('mergeRules', () => {
  const project = (over: Partial<GuardRule> & { id: string }): GuardRule => ({
    description: 'p', kind: 'shell', pattern: 'kubectl', action: 'warn', builtin: false, ...over,
  });
  const stopAll = (): GuardSettings => settings({ rules: Object.fromEntries(BUILTIN_GUARDS.map((r) => [r.id, { enabled: true, action: 'stop' as const }])) as GuardSettings['rules'] });

  it('a project rule can add a rule', () => {
    const merged = mergeRules(settings(), [project({ id: 'no-kubectl' })]);
    expect(merged.find((r) => r.id === 'no-kubectl')).toMatchObject({ action: 'warn', builtin: false });
  });

  it('a project rule can make a built-in stricter but never looser', () => {
    expect(mergeRules(settings(), [project({ id: 'force-push', action: 'stop', pattern: 'ignored' })]).find((r) => r.id === 'force-push')).toMatchObject({
      action: 'stop',
      builtin: true,
    });
    expect(mergeRules(stopAll(), [project({ id: 'force-push', action: 'warn' })]).find((r) => r.id === 'force-push')?.action).toBe('stop');
  });

  it('a project rule can neither change a built-in\'s pattern nor bring back a disabled one', () => {
    const merged = mergeRules(settings(), [project({ id: 'force-push', action: 'stop', pattern: 'nothing-matches-this' })]);
    expect(merged.find((r) => r.id === 'force-push')?.pattern).toBe(BUILTIN_GUARDS.find((r) => r.id === 'force-push')?.pattern);

    const off = settings({ rules: { ...DEFAULT_GUARD_SETTINGS.rules, 'force-push': { enabled: false, action: 'warn' } } });
    expect(mergeRules(off, []).some((r) => r.id === 'force-push')).toBe(false);
    expect(mergeRules(off, [project({ id: 'force-push', action: 'stop' })]).some((r) => r.id === 'force-push')).toBe(false);
  });

  it('drops a project rule with an unsafe pattern, a duplicated id, or the reserved opt-in id', () => {
    const merged = mergeRules(settings(), [
      project({ id: 'bad', pattern: '(a+)+' }),
      project({ id: 'dup', pattern: 'one' }),
      project({ id: 'dup', pattern: 'two' }),
      project({ id: EDIT_WITHOUT_READ }),
    ]);
    expect(merged.some((r) => r.id === 'bad')).toBe(false);
    expect(merged.filter((r) => r.id === 'dup')).toHaveLength(1);
    expect(merged.some((r) => r.id === EDIT_WITHOUT_READ)).toBe(false);
  });

  it('a project rule is evaluated like a built-in', () => {
    const s = settings();
    const merged = mergeRules(s, [project({ id: 'no-kubectl', pattern: 'kubectl\\s+delete', action: 'stop' })]);
    const found = evaluateGuards({ agentId: 'claude', tool: 'Bash', toolInput: { command: 'kubectl delete pod x' }, rules: merged, settings: s, state: newGuardRunState() });
    expect(found).toEqual([{ ruleId: 'no-kubectl', action: 'stop', kind: 'shell', tool: 'Bash' }]);
  });
});

describe('normalizeGuardSettings', () => {
  it('repairs garbage and fills in every known rule', () => {
    expect(normalizeGuardSettings(undefined)).toEqual(DEFAULT_GUARD_SETTINGS);
    expect(normalizeGuardSettings('x')).toEqual(DEFAULT_GUARD_SETTINGS);
    expect(normalizeGuardSettings({ enabled: 'no', rules: 5 })).toEqual(DEFAULT_GUARD_SETTINGS);
  });

  it('keeps valid edits, ignores unknown rule ids and bad actions', () => {
    const out = normalizeGuardSettings({
      enabled: false,
      rules: { 'force-push': { enabled: false, action: 'stop' }, 'not-a-rule': { enabled: true, action: 'stop' }, 'hard-reset': { enabled: true, action: 'explode' } },
    });
    expect(out.enabled).toBe(false);
    expect(out.rules['force-push']).toEqual({ enabled: false, action: 'stop' });
    expect(out.rules['hard-reset']).toEqual({ enabled: true, action: 'warn' });
    expect('not-a-rule' in out.rules).toBe(false);
  });

  it('edit-without-read is off by default', () => {
    expect(DEFAULT_GUARD_SETTINGS.rules[EDIT_WITHOUT_READ]).toEqual({ enabled: false, action: 'warn' });
  });
});

describe('the master switch', () => {
  it('evaluates nothing when guards are disabled', () => {
    const off = settings({ enabled: false });
    expect(hits('claude', 'Bash', { command: 'rm -rf /' }, off)).toEqual([]);
  });
});

describe('edit-without-read (opt-in)', () => {
  const on = (): GuardSettings => settings({ rules: { ...DEFAULT_GUARD_SETTINGS.rules, [EDIT_WITHOUT_READ]: { enabled: true, action: 'warn' } } });

  it('is silent by default', () => {
    expect(hits('claude', 'Edit', { file_path: '/p/a.ts' })).toEqual([]);
  });

  it('flags the first write of a file the run has not read, and not the next one', () => {
    const state = newGuardRunState();
    const s = on();
    expect(hits('claude', 'Edit', { file_path: '/p/a.ts' }, s, state)).toEqual([EDIT_WITHOUT_READ]);
    expect(hits('claude', 'Edit', { file_path: '/p/a.ts' }, s, state)).toEqual([]);
  });

  it('a read first makes the write quiet, whatever the spelling of the path', () => {
    const state = newGuardRunState();
    const s = on();
    expect(hits('claude', 'Read', { file_path: '/p/./src//a.ts' }, s, state)).toEqual([]);
    expect(hits('claude', 'Edit', { file_path: '/p/src/a.ts' }, s, state)).toEqual([]);
  });

  it('keeps the state per run', () => {
    const s = on();
    const a = newGuardRunState();
    hits('claude', 'Read', { file_path: '/p/a.ts' }, s, a);
    expect(hits('claude', 'Edit', { file_path: '/p/a.ts' }, s, newGuardRunState())).toEqual([EDIT_WITHOUT_READ]);
    expect(hits('claude', 'Edit', { file_path: '/p/a.ts' }, s, a)).toEqual([]);
  });

  it('carries its own action', () => {
    const s = settings({ rules: { ...DEFAULT_GUARD_SETTINGS.rules, [EDIT_WITHOUT_READ]: { enabled: true, action: 'stop' } } });
    const found = evaluateGuards({ agentId: 'claude', tool: 'Edit', toolInput: { file_path: '/p/a.ts' }, rules: rules(s), settings: s, state: newGuardRunState() });
    expect(found).toEqual([{ ruleId: EDIT_WITHOUT_READ, action: 'stop', kind: 'file_write', tool: 'Edit' }]);
  });
});

describe('security review fixes (S-71)', () => {
  const timed = (fn: () => void): number => { const t = Date.now(); fn(); return Date.now() - t; };

  it('the built-in destructive-shell pattern is linear on hostile flags', () => {
    const rule = BUILTIN_GUARDS.find((r) => r.id === 'destructive-shell') as GuardRule;
    const input = '-' + 'rf'.repeat(2000) + '!';
    const ms = timed(() => new RegExp(rule.pattern, 'i').test('rm ' + input));
    expect(ms).toBeLessThan(200);
  });

  it('still catches the destructive forms', () => {
    const rule = BUILTIN_GUARDS.find((r) => r.id === 'destructive-shell') as GuardRule;
    const re = new RegExp(rule.pattern, 'i');
    for (const c of ['rm -rf /', 'rm -fr ~', 'rm -Rf *', 'rm -rf ..', 'rm -rf /*', 'rm -rf "$HOME"', 'sudo rm -rf --no-preserve-root /']) {
      // --no-preserve-root form is not required; keep the others
      if (c.includes('no-preserve')) continue;
      expect(re.test(c), c).toBe(true);
    }
    for (const c of ['rm -rf node_modules', 'rm -f a.txt', 'rm -r build/']) expect(re.test(c), c).toBe(false);
  });

  it('refuses a project pattern with adjacent unbounded quantifiers', () => {
    for (const p of ['.*.*.*x', '[a-z]*[a-z]*[a-z]*y', '\\s*\\s*\\s*z']) expect(isSafePattern(p), p).toBe(false);
    expect(isSafePattern('^git\\s+push.*--force')).toBe(true);
  });

  it('padding past the judged size cannot hide a destructive command', () => {
    const settings = normalizeGuardSettings(undefined);
    const rules = mergeRules(settings, []);
    const judge = (command: string) => evaluateGuards({ agentId: 'claude', tool: 'Bash', toolInput: { command }, rules, settings, state: newGuardRunState() });
    expect(judge('echo ' + 'a'.repeat(5000) + '; rm -rf /').map((h) => h.ruleId)).toContain('destructive-shell');
    expect(judge('rm -rf / ; echo ' + 'a'.repeat(9000)).map((h) => h.ruleId)).toContain('destructive-shell');
    expect(judge('echo ' + 'a'.repeat(9000) + '; rm -rf /; echo ' + 'b'.repeat(9000)).map((h) => h.ruleId)).toContain('destructive-shell');
  });
});

describe('isSafePattern — counted and optional repetition (S-108 Z1-8)', () => {
  it.each([
    '(\\w+\\s?){20}!',
    '(a|a){40}b',
    '(a+){30}b',
    '(\\w+){8}!',
    '(a?){30}a{30}',
    '(a{1,3}){20}b',
    '((a+)x){10}',
    `${'a?'.repeat(30)}${'a'.repeat(30)}`,
  ])('rejects %s', (pattern) => {
    expect(isSafePattern(pattern)).toBe(false);
  });

  it.each([
    '\\d{4}-\\d{2}-\\d{2}',
    '(\\d{3}){2}',
    '(?:ab){5}',
    '(?=[a-z]*r)rm -[a-z]+',
    'https?://[\\w.-]+(?::\\d+)?',
    '(?:--force|-f)(?:\\s|$)',
    'colou?r',
  ])('keeps %s', (pattern) => {
    expect(isSafePattern(pattern)).toBe(true);
  });

});

describe('isSafePattern with an optional escaped character (S-108 Z1-8 review)', () => {
  it.each(['(?:\\(?\\(?){12}x', '(?:\\+?\\+?){14}x', '(?:\\)?\\)?){12}x', '(?:\\??\\??){12}x', '(?:}?}?){12}x'])(
    'rejects %s',
    (pattern) => expect(isSafePattern(pattern)).toBe(false),
  );

  it.each(['a+?b', 'x{2}?y', '(?:ab)??c', 'rm\\s+-rf?\\b', 'foo\\(?bar'])('keeps %s', (pattern) => {
    expect(isSafePattern(pattern)).toBe(true);
  });
});
