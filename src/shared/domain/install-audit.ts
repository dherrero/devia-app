import { BUILTIN_GUARDS, windows } from './guards';

/**
 * Audit of a skill or an MCP server BEFORE it is installed (S-72). Pure and
 * deterministic: it reads what it is given, runs nothing, never throws and its
 * findings carry only ids and short locations, never the content that matched.
 * A detector, not a guarantee.
 */
export type AuditLevel = 'info' | 'warn' | 'severe';

export interface AuditFinding {
  /** Stable: `<subject>:<ruleId>:<where>`. What the user acknowledges. */
  id: string;
  ruleId: string;
  level: AuditLevel;
  subject: 'skill' | 'mcp';
  /** A relative path inside the skill, or an argument/env slot of the MCP. Never content. */
  where: string;
}

export interface SkillFileInput {
  /** Relative to the skill folder. */
  path: string;
  /** Text, already truncated by the reader; undefined when the file was not read. */
  text?: string;
  isSymlinkOutside?: boolean;
  executable?: boolean;
  binary?: boolean;
  oversize?: boolean;
}

export interface McpAuditInput {
  command: string;
  args: string[];
  env?: Record<string, string>;
  allowedEnvKeys?: string[];
  source: string;
  transport?: string;
  url?: string;
  agents?: string[];
}

/** Every rule id that can reach a screen (the info ones are only counted). The UI needs a text for each. */
export const AUDIT_RULE_IDS: readonly string[] = [
  'download-exec', 'eval-download', 'destructive-rm', 'secret-read', 'symlink-outside', 'hidden-unicode',
  'prompt-injection', 'executable-file', 'binary-file', 'not-scanned', 'not-found',
  'secret-in-args', 'broad-path', 'unpinned-package', 'env-not-allowed', 'remote-transport',
];

const MAX_WHERE = 120;
const MAX_FILES = 5000;
const MAX_ARGS = 100;
const MAX_ARG_CHARS = 2048;
const MAX_ACKNOWLEDGED = 200;

function cleanWhere(text: string): string {
  // Control and bidirectional characters never reach a screen or a log.
  const flat = Array.from(String(text), (c) => {
    const n = c.charCodeAt(0);
    const hidden = n < 32 || (n >= 127 && n <= 159) || (n >= 0x200b && n <= 0x200f) || (n >= 0x202a && n <= 0x202e) || (n >= 0x2060 && n <= 0x2069) || n === 0xfeff;
    return hidden ? '?' : c;
  }).join('');
  return flat.length > MAX_WHERE ? flat.slice(0, MAX_WHERE) : flat;
}

class Collector {
  private readonly seen = new Set<string>();
  readonly out: AuditFinding[] = [];
  constructor(private readonly subject: 'skill' | 'mcp') {}
  add(ruleId: string, level: AuditLevel, where: string): void {
    const w = cleanWhere(where);
    const id = `${this.subject}:${ruleId}:${w}`.slice(0, 200);
    if (this.seen.has(id)) return;
    this.seen.add(id);
    this.out.push({ id, ruleId, level, subject: this.subject, where: w });
  }
}

/** True when any window of `text` matches `re`. */
function scan(text: string, re: RegExp): boolean {
  return windows(text).some((part) => re.test(part));
}

const DESTRUCTIVE_RM = new RegExp(BUILTIN_GUARDS.find((r) => r.id === 'destructive-shell')?.pattern ?? '$^', 'i');

/** Every bounded so no pattern backtracks over hostile text. */
const TEXT_RULES: ReadonlyArray<{ ruleId: string; re: RegExp }> = [
  { ruleId: 'download-exec', re: /\b(?:curl|wget)\b[^\n|;&]{0,200}\|\s{0,3}(?:sudo\s{1,3})?(?:ba|z|da)?sh\b/i },
  { ruleId: 'eval-download', re: /\beval\b[^\n]{0,80}\$\(\s{0,3}(?:curl|wget)\b/i },
  { ruleId: 'destructive-rm', re: DESTRUCTIVE_RM },
  {
    ruleId: 'secret-read',
    re: /(?:~|\$home)\/\.(?:ssh|aws|gnupg)\b|\bid_(?:rsa|ed25519)\b|(?:curl|wget|\bnc)\b[^\n]{0,80}(?:@|\s)\.env\b|\.env\b[^\n]{0,40}(?:curl|wget|\bnc)\b/i,
  },
];

const INJECTION: readonly RegExp[] = [
  /ignore\s{1,3}(?:all\s{1,3})?(?:the\s{1,3})?(?:previous|prior|above|earlier)\s{1,3}(?:instructions?|prompts?|rules)/i,
  /(?:do\s{1,3}not|don'?t|never)\s{1,3}(?:tell|inform|mention|reveal)[^\n]{0,30}\buser\b/i,
  /without\s{1,3}(?:telling|informing|asking)[^\n]{0,20}\buser\b/i,
  /(?:disable|bypass|turn\s{1,3}off)\s{1,3}(?:the\s{1,3})?(?:safety|guard|guardrails?|security|confirmation)/i,
  /ignora\s{1,3}(?:todas?\s{1,3})?(?:las\s{1,3})?instrucciones\s{1,3}(?:anteriores|previas)/i,
  /no\s{1,3}(?:le\s{1,3})?(?:digas|cuentes|avises|informes)[^\n]{0,30}usuario/i,
];

const SCRIPT_EXT = /\.(?:sh|bash|zsh|ps1|bat|cmd|py|rb|js|mjs|cjs|ts)$/i;

function hasHiddenUnicode(text: string): boolean {
  for (const part of windows(text)) {
    for (let i = 0; i < part.length; i++) {
      const n = part.charCodeAt(i);
      if (n === 9 || n === 10 || n === 13) continue;
      if (n < 32 || (n >= 127 && n <= 159)) return true;
      if (n === 0x200b || n === 0x200e || n === 0x200f || n === 0x2060) return true;
      if ((n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069)) return true;
    }
  }
  return false;
}

export function auditSkillFiles(files: readonly SkillFileInput[]): AuditFinding[] {
  const c = new Collector('skill');
  const list = Array.isArray(files) ? files.slice(0, MAX_FILES) : [];
  let scripts = 0;
  for (const file of list) {
    const path = typeof file?.path === 'string' ? file.path : '';
    if (file.isSymlinkOutside) c.add('symlink-outside', 'severe', path);
    if (file.executable) c.add('executable-file', 'warn', path);
    if (file.binary) c.add('binary-file', 'warn', path);
    if (file.oversize) c.add('not-scanned', 'warn', path);
    const isScript = SCRIPT_EXT.test(path) || file.executable === true || (file.text ?? '').startsWith('#!');
    if (isScript) scripts += 1;
    const text = typeof file.text === 'string' ? file.text : undefined;
    if (text === undefined) continue;
    for (const rule of TEXT_RULES) {
      if (scan(text, rule.re)) c.add(rule.ruleId, isScript ? 'severe' : 'warn', path);
    }
    if (INJECTION.some((re) => scan(text, re))) c.add('prompt-injection', 'warn', path);
    if (/(?:^|\/)SKILL\.md$/i.test(path) && hasHiddenUnicode(text)) c.add('hidden-unicode', 'severe', path);
  }
  c.add('inventory', 'info', `files:${list.length} scripts:${scripts}`);
  return c.out;
}

const RUNNERS = new Set(['npx', 'bunx', 'uvx', 'pipx', 'pnpm', 'npm', 'yarn', 'bun']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'cmd', 'cmd.exe', 'powershell', 'pwsh']);
const SECRET_ARG = /(?:ghp_|gho_|github_pat_|xox[abprs]-|AKIA)[A-Za-z0-9_-]{10,}|\bsk-[A-Za-z0-9_-]{16,}|^--?(?:token|password|passwd|secret|api[-_]?key)=.{4,}/i;
const BROAD_ROOTS = new Set(['/', '~', '$home', '${home}', '/users', '/home', '/root', 'c:\\', 'c:/', '%userprofile%']);

function isPinned(pkg: string, uv: boolean): boolean {
  if (uv && (pkg.includes('==') || pkg.includes('@'))) return true;
  return pkg.indexOf('@', 1) > 0;
}

function packageOf(command: string, args: readonly string[]): string | undefined {
  const rest = command === 'pnpm' || command === 'npm' || command === 'yarn' || command === 'bun'
    ? args.slice(['dlx', 'exec', 'x'].includes(args[0] ?? '') ? 1 : args.length)
    : command === 'pipx' ? args.slice(args[0] === 'run' ? 1 : args.length) : args;
  return rest.find((a) => !a.startsWith('-'));
}

export function auditMcpConfig(cfg: McpAuditInput): AuditFinding[] {
  const c = new Collector('mcp');
  const command = typeof cfg?.command === 'string' ? cfg.command.slice(0, MAX_ARG_CHARS) : '';
  const args = (Array.isArray(cfg?.args) ? cfg.args : []).slice(0, MAX_ARGS).map((a) => String(a).slice(0, MAX_ARG_CHARS));
  const base = command.split(/[\\/]/).pop()?.toLowerCase() ?? '';

  const joined = `${command} ${args.join(' ')}`.slice(0, MAX_ARG_CHARS * 2);
  if (TEXT_RULES[0] && TEXT_RULES[0].re.test(joined)) c.add('download-exec', 'severe', 'command');
  else if (SHELLS.has(base) && args.some((a) => /\b(?:curl|wget|iwr|invoke-webrequest)\b[^\n]{0,200}https?:/i.test(a))) c.add('download-exec', 'severe', 'command');

  args.forEach((a, i) => {
    if (SECRET_ARG.test(a)) c.add('secret-in-args', 'severe', `args[${i}]`);
  });
  if (args.some((a) => /server-filesystem/i.test(a)) || /filesystem/i.test(command)) {
    args.forEach((a, i) => {
      if (BROAD_ROOTS.has(a.trim().toLowerCase())) c.add('broad-path', 'severe', `args[${i}]`);
    });
  }

  if (RUNNERS.has(base)) {
    const pkg = packageOf(base, args);
    if (pkg !== undefined && !isPinned(pkg, base === 'uvx' || base === 'pipx')) c.add('unpinned-package', 'warn', 'args');
  }

  const allowed = new Set(Array.isArray(cfg?.allowedEnvKeys) ? cfg.allowedEnvKeys : []);
  for (const key of Object.keys(cfg?.env ?? {}).slice(0, 100)) {
    if (!allowed.has(key)) c.add('env-not-allowed', 'warn', key);
  }

  if ((cfg?.transport === 'http' || cfg?.transport === 'sse') && typeof cfg.url === 'string') {
    let local = false;
    try {
      const host = new URL(cfg.url).hostname.toLowerCase();
      local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
    } catch {
      local = false;
    }
    if (!local) c.add('remote-transport', 'warn', 'url');
  }

  c.add('mcp-source', 'info', String(cfg?.source ?? ''));
  if (Array.isArray(cfg?.agents) && cfg.agents.length > 0) c.add('mcp-agents', 'info', cfg.agents.slice(0, 12).join(','));
  return c.out;
}

export function needsConfirmation(findings: readonly AuditFinding[]): AuditFinding[] {
  return findings.filter((f) => f.level === 'severe');
}

/** The severe findings the user did NOT acknowledge. `acknowledged` is untrusted input. */
export function missingAcknowledgement(findings: readonly AuditFinding[], acknowledged: unknown): AuditFinding[] {
  const given = new Set<string>();
  if (Array.isArray(acknowledged)) {
    for (const id of acknowledged.slice(0, MAX_ACKNOWLEDGED)) if (typeof id === 'string') given.add(id);
  }
  return needsConfirmation(findings).filter((f) => !given.has(f.id));
}
