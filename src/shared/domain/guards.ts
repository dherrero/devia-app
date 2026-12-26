/**
 * Guards (S-71): a rules engine over the agent-agnostic stream of tool calls.
 * It is a DETECTOR, not a sandbox: it judges a call after the agent emitted it,
 * so it can warn or stop the run but cannot prevent the call. Pure domain: no
 * Node, no Electron.
 *
 * Tool inputs are written by the agent and must be treated as hostile: patterns
 * are vetted (`isSafePattern`), the judged text is capped, and nothing of the
 * matched content leaves this module (a hit carries ids only).
 */

export type ToolCallKind = 'shell' | 'file_write' | 'file_read' | 'other';

export interface NormalizedToolCall {
  kind: ToolCallKind;
  command?: string;
  path?: string;
  /** True when the tool name was guessed rather than known from the agent's own mapper. */
  heuristic: boolean;
}

const SHELL_NAMES = new Set(['bash', 'shell', 'run_shell_command', 'exec_command', 'execute_command', 'terminal']);
const WRITE_NAMES = new Set(['edit', 'write', 'multiedit', 'notebookedit', 'write_file', 'replace', 'create_file', 'str_replace_editor']);
const READ_NAMES = new Set(['read', 'read_file', 'view', 'cat']);
/** Agents with their own mapper and recorded fixtures: for them these names are known, not guessed. */
const KNOWN_AGENTS = new Set(['claude', 'pi', 'opencode']);
const KNOWN_NAMES = new Set(['bash', 'edit', 'write', 'multiedit', 'notebookedit', 'read']);

const COMMAND_KEYS = ['command', 'cmd', 'script'] as const;
const PATH_KEYS = ['file_path', 'path', 'filePath', 'filename', 'notebook_path'] as const;

function pick(input: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = input[key];
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return undefined;
}

export function normalizeToolCall(agentId: string, name: string, input: unknown): NormalizedToolCall {
  const other: NormalizedToolCall = { kind: 'other', heuristic: true };
  if (typeof name !== 'string' || name.startsWith('mcp__')) return other;
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return other;
  const record = input as Record<string, unknown>;
  const lower = name.toLowerCase();
  const heuristic = !(KNOWN_AGENTS.has(agentId) && KNOWN_NAMES.has(lower));
  if (SHELL_NAMES.has(lower)) {
    const command = pick(record, COMMAND_KEYS);
    return command === undefined ? other : { kind: 'shell', command, heuristic };
  }
  if (WRITE_NAMES.has(lower)) {
    const path = pick(record, PATH_KEYS);
    return path === undefined ? other : { kind: 'file_write', path, heuristic };
  }
  if (READ_NAMES.has(lower)) {
    const path = pick(record, PATH_KEYS);
    return path === undefined ? other : { kind: 'file_read', path, heuristic };
  }
  return other;
}

export type GuardAction = 'warn' | 'stop';

export interface GuardRule {
  id: string;
  description: string;
  kind: 'shell' | 'file_write';
  pattern: string;
  action: GuardAction;
  builtin: boolean;
}

export interface GuardRuleSetting {
  enabled: boolean;
  action: GuardAction;
}

export interface GuardSettings {
  enabled: boolean;
  /** By rule id: every built-in plus the opt-in `edit-without-read`. */
  rules: Record<string, GuardRuleSetting>;
}

/** The opt-in rule that is judged by per-run state instead of a pattern. */
export const EDIT_WITHOUT_READ = 'edit-without-read';

export const BUILTIN_GUARDS: readonly GuardRule[] = Object.freeze([
  {
    id: 'destructive-shell',
    description: 'A recursive force delete of the root, the home folder, a wildcard or the parent folder',
    kind: 'shell',
    pattern: '\\brm\\s+-(?=[a-z]*r)(?=[a-z]*f)[a-z]+\\s+(?:--\\s+)?["\']?(?:/|~|\\$home|\\*|\\.{1,2})\\*?["\']?(?:\\s|/|;|&|\\||$)',
    action: 'warn',
    builtin: true,
  },
  {
    id: 'force-push',
    description: 'A git push with --force or -f (not --force-with-lease)',
    kind: 'shell',
    pattern: '\\bgit\\s+push\\b[^|;&\\n]*\\s(?:--force(?!-)|-f)(?:\\s|$)',
    action: 'warn',
    builtin: true,
  },
  {
    id: 'hard-reset',
    description: 'A git reset --hard, which discards uncommitted work',
    kind: 'shell',
    pattern: '\\bgit\\s+reset\\b[^|;&\\n]*--hard\\b',
    action: 'warn',
    builtin: true,
  },
  {
    id: 'secret-file-write',
    description: 'A write to a file that usually holds secrets (.env, private keys, certificates, credentials)',
    kind: 'file_write',
    pattern:
      '(?:^|/)\\.env(?:\\.(?!example\\b|sample\\b|template\\b)[a-z0-9._-]+)?$|(?:^|/)id_(?:rsa|dsa|ecdsa|ed25519)$|\\.(?:pem|key|p12|pfx)$|(?:^|/)\\.(?:npmrc|netrc|pgpass)$|(?:^|/)credentials(?:\\.json)?$',
    action: 'warn',
    builtin: true,
  },
]);

export const DEFAULT_GUARD_SETTINGS: Readonly<GuardSettings> = Object.freeze({
  enabled: true,
  rules: Object.freeze({
    ...Object.fromEntries(BUILTIN_GUARDS.map((r) => [r.id, Object.freeze({ enabled: true, action: 'warn' as const })])),
    [EDIT_WITHOUT_READ]: Object.freeze({ enabled: false, action: 'warn' as const }),
  }),
}) as Readonly<GuardSettings>;

const KNOWN_RULE_IDS = new Set<string>([...BUILTIN_GUARDS.map((r) => r.id), EDIT_WITHOUT_READ]);

/** Repair a persisted (possibly absent or malformed) block; unknown rule ids are dropped. */
export function normalizeGuardSettings(raw: unknown): GuardSettings {
  const r = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const enabled = typeof r['enabled'] === 'boolean' ? r['enabled'] : DEFAULT_GUARD_SETTINGS.enabled;
  const given =
    r['rules'] !== null && typeof r['rules'] === 'object' && !Array.isArray(r['rules']) ? (r['rules'] as Record<string, unknown>) : {};
  const rules: Record<string, GuardRuleSetting> = {};
  for (const id of KNOWN_RULE_IDS) {
    const fallback = DEFAULT_GUARD_SETTINGS.rules[id] as GuardRuleSetting;
    const entry = given[id];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      rules[id] = { ...fallback };
      continue;
    }
    const e = entry as Record<string, unknown>;
    rules[id] = {
      enabled: typeof e['enabled'] === 'boolean' ? e['enabled'] : fallback.enabled,
      action: e['action'] === 'warn' || e['action'] === 'stop' ? e['action'] : fallback.action,
    };
  }
  return { enabled, rules };
}

const MAX_PATTERN = 200;
const MAX_UNBOUNDED = 2;
/** Each `?` doubles the paths a failing match can try. */
const MAX_OPTIONAL = 12;
/** `{n}` with n > 1, `{n,}` or `{n,m}`: the preceding atom is run again and again. */
const COUNTED_RE = /^\{(?:(?:[2-9]|\d{2,})\}|\d+,\d*\})/;

/**
 * A pattern is safe to run over hostile input when it compiles, is short and
 * cannot backtrack catastrophically. Conservative on purpose: a repeated group
 * (`*`, `+`, `{n}`, `{n,}`, `{n,m}`) may contain neither a variable quantifier
 * nor an alternation, and back-references are refused.
 */
export function isSafePattern(pattern: string): boolean {
  if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > MAX_PATTERN) return false;
  try {
    new RegExp(pattern, 'i');
  } catch {
    return false;
  }
  if (/\\[1-9]/.test(pattern)) return false;

  // frames[i]: does the open group contain a variable quantifier or an alternation?
  const frames: boolean[] = [];
  let unbounded = 0;
  let optional = 0;
  let inClass = false;
  // After `(` a `?` is group syntax, and after a quantifier it only makes it lazy. Tracked by
  // token: an escaped `\(` or a literal `}` is an ordinary character that `?` makes optional.
  let previous: 'atom' | 'open' | 'quantifier' = 'atom';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] as string;
    const before = previous;
    previous = 'atom';
    if (c === '\\') {
      i++;
      continue;
    }
    if (inClass) {
      if (c === ']') inClass = false;
      continue;
    }
    if (c === '[') {
      inClass = true;
      continue;
    }
    if (c === '(') {
      previous = 'open';
      frames.push(false);
      continue;
    }
    if (c === '|') {
      if (frames.length > 0) frames[frames.length - 1] = true;
      continue;
    }
    const braces = c === '{' ? /^\{\d+(,\d*)?\}/.exec(pattern.slice(i)) : null;
    if (braces && braces[1] === undefined) {
      previous = 'quantifier';
      i += braces[0].length - 1;
      continue;
    }
    if (c === '*' || c === '+' || braces) {
      previous = 'quantifier';
      if (braces) i += braces[0].length - 1;
      // Adjacent unbounded quantifiers multiply (`.*.*.*x` is cubic): at most two per pattern.
      if (++unbounded > MAX_UNBOUNDED) return false;
      if (frames.length > 0) frames[frames.length - 1] = true;
      continue;
    }
    if (c === '?') {
      if (before !== 'atom') continue;
      previous = 'quantifier';
      if (++optional > MAX_OPTIONAL) return false;
      if (frames.length > 0) frames[frames.length - 1] = true;
      continue;
    }
    if (c === ')') {
      const risky = frames.pop() ?? false;
      const next = pattern[i + 1];
      const repeated = next === '*' || next === '+' || (next === '{' && COUNTED_RE.test(pattern.slice(i + 1)));
      if (risky && repeated) return false;
      // The enclosing group now contains a repeated group (or a risky one).
      if (frames.length > 0 && (risky || (repeated && next !== '{'))) frames[frames.length - 1] = true;
    }
  }
  return frames.length === 0;
}

/**
 * The rules in force: the built-ins as the user configured them, plus the
 * project's own. A project rule can ADD a rule or make a built-in STRICTER; it
 * can never disable one, change its pattern or lower its action (the agent can
 * write those files). A built-in the user disabled stays disabled.
 */
export function mergeRules(settings: GuardSettings, projectRules: readonly GuardRule[]): GuardRule[] {
  const out: GuardRule[] = [];
  const project = new Map<string, GuardRule>();
  for (const rule of projectRules) {
    if (rule.id === EDIT_WITHOUT_READ || project.has(rule.id) || !isSafePattern(rule.pattern)) continue;
    project.set(rule.id, rule);
  }
  for (const builtin of BUILTIN_GUARDS) {
    const setting = settings.rules[builtin.id] ?? (DEFAULT_GUARD_SETTINGS.rules[builtin.id] as GuardRuleSetting);
    if (!setting.enabled) continue;
    const stricter = project.get(builtin.id)?.action === 'stop' ? 'stop' : undefined;
    out.push({ ...builtin, action: setting.action === 'stop' || stricter ? 'stop' : 'warn' });
  }
  const builtinIds = new Set<string>(BUILTIN_GUARDS.map((r) => r.id));
  for (const rule of project.values()) {
    if (!builtinIds.has(rule.id)) out.push({ ...rule, builtin: false });
  }
  return out;
}

export interface GuardRunState {
  /** Normalised paths this run has read or already written. */
  read: Set<string>;
}

export function newGuardRunState(): GuardRunState {
  return { read: new Set() };
}

export interface GuardHit {
  ruleId: string;
  action: GuardAction;
  kind: ToolCallKind;
  tool: string;
}

/** What a surface hears about a hit. Never the command or the path: only ids and the rule's own description. */
export interface GuardTriggeredEvent {
  project: string;
  runId: string;
  agentId: string;
  ruleId: string;
  action: GuardAction;
  tool: string;
  kind: ToolCallKind;
  description: string;
}

const MAX_JUDGED = 4096;
/** Beyond this the text is judged in overlapping windows (head and tail included), so padding cannot hide a command. */
const MAX_SCANNED = 65536;

export function windows(text: string, maxScanned: number = MAX_SCANNED): string[] {
  if (text.length <= MAX_JUDGED) return [text];
  const scanned = text.length > maxScanned ? text.slice(0, maxScanned / 2) + '\n' + text.slice(-maxScanned / 2) : text;
  const out: string[] = [];
  for (let at = 0; at < scanned.length; at += MAX_JUDGED / 2) out.push(scanned.slice(at, at + MAX_JUDGED));
  return out;
}

function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    parts.push(part);
  }
  return (path.startsWith('/') ? '/' : '') + parts.join('/');
}

/**
 * Judges ONE tool call. Never throws; unknown tools match nothing. The hit
 * carries ids only: the command or the path is not part of any output.
 */
export function evaluateGuards(input: {
  agentId: string;
  tool: string;
  toolInput: unknown;
  rules: readonly GuardRule[];
  settings: GuardSettings;
  state: GuardRunState;
}): GuardHit[] {
  const { settings, state } = input;
  if (!settings.enabled) return [];
  const call = normalizeToolCall(input.agentId, input.tool, input.toolInput);
  if (call.kind === 'other') return [];
  const hits: GuardHit[] = [];

  if (call.kind === 'file_read' && call.path !== undefined) {
    state.read.add(normalizePath(call.path));
    return hits;
  }

  const judgedText = call.kind === 'shell' ? call.command : call.path;
  if (judgedText !== undefined) {
    const parts = windows(judgedText);
    for (const rule of input.rules) {
      if (rule.kind !== call.kind) continue;
      let matched = false;
      try {
        const re = new RegExp(rule.pattern, 'i');
        matched = parts.some((part) => re.test(part));
      } catch {
        matched = false;
      }
      if (matched) hits.push({ ruleId: rule.id, action: rule.action, kind: call.kind, tool: input.tool });
    }
  }

  if (call.kind === 'file_write' && call.path !== undefined) {
    const path = normalizePath(call.path);
    const optIn = settings.rules[EDIT_WITHOUT_READ];
    if (optIn?.enabled === true && !state.read.has(path)) {
      hits.push({ ruleId: EDIT_WITHOUT_READ, action: optIn.action, kind: 'file_write', tool: input.tool });
    }
    // A written file counts as known from now on: only the FIRST write is flagged.
    state.read.add(path);
  }
  return hits;
}
