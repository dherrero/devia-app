import * as fs from 'node:fs';
import { writeFileAtomic } from './persistence/safe-file';
import * as path from 'node:path';

/**
 * Writes a default `.claude/settings.local.json` inside a project so that
 * Claude can run there without first prompting for permissions, and adds
 * the file to the project's `.gitignore` so the local overrides stay local.
 *
 * Idempotent and conservative: skips entirely when the settings file
 * already exists (preserves user overrides and config that ships with a
 * base or cloned repo), and only appends to `.gitignore` when no existing
 * line already covers `.claude/settings.local.json`.
 */
export function ensureClaudeDefaults(projectAbsPath: string): void {
  const settingsPath = path.join(projectAbsPath, CLAUDE_SETTINGS_REL);
  if (fs.existsSync(settingsPath)) return;

  try {
    writeFileAtomic(settingsPath, JSON.stringify(DEFAULT_CLAUDE_SETTINGS, null, 2) + '\n', { root: projectAbsPath });
  } catch (error) {
    console.warn('[claude-defaults] default settings not written:', (error as Error).message);
    return;
  }

  appendGitignoreEntry(projectAbsPath, CLAUDE_SETTINGS_REL);
}

const CLAUDE_SETTINGS_REL = '.claude/settings.local.json';

const DEFAULT_CLAUDE_SETTINGS = {
  permissions: {
    allow: [
      'Bash(git status)',
      'Bash(git diff*)',
      'Bash(git log*)',
      'Bash(git add*)',
      'Bash(git commit*)',
      'Bash(git checkout*)',
      'Bash(git branch*)',
      'Bash(git push -u origin feat/*)',
      'Bash(git push origin feat/*)',
      'Bash(git push -u origin fix/*)',
      'Bash(git push origin fix/*)',
      'Bash(ls*)',
      'Bash(cat*)',
      'Bash(mkdir*)',
      'Bash(npm install*)',
      'Bash(npm run*)',
      'Bash(npx *)',
      'Write(*)',
      'Edit(*)',
      'Read(*)',
    ],
    deny: [
      'Bash(rm -rf*)',
      'Bash(git push --force*)',
      'Bash(git reset --hard*)',
      'Bash(git push origin main*)',
      'Bash(git push origin master*)',
    ],
  },
};

// Any of these lines already cover `.claude/settings.local.json`, so a
// dedicated entry on top would be redundant.
const GITIGNORE_COVERING_PATTERNS = [
  '.claude/settings.local.json',
  '.claude/',
  '.claude',
  '.claude/*',
];

function coversEntry(content: string): boolean {
  return content.split(/\r?\n/).map((l) => l.trim()).some((l) => GITIGNORE_COVERING_PATTERNS.includes(l));
}

/** The repository's shared git dir, following a linked worktree's `.git` pointer file. */
function commonGitDir(projectAbsPath: string): string | null {
  const dotGit = path.join(projectAbsPath, '.git');
  try {
    if (fs.statSync(dotGit).isDirectory()) return dotGit;
    const pointer = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim();
    if (!pointer) return null;
    const gitDir = path.resolve(projectAbsPath, pointer);
    const commonDir = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
    return path.resolve(gitDir, commonDir);
  } catch {
    return null;
  }
}

function appendLine(file: string, existing: string, entry: string): void {
  const prefix = existing.length === 0 || existing.endsWith('\n') ? '' : '\n';
  // A repository's .gitignore stays inside it; git's own info/exclude may live elsewhere.
  const root = path.basename(file) === '.gitignore' ? { root: path.dirname(file) } : {};
  writeFileAtomic(file, existing + prefix + entry + '\n', root);
}

/**
 * Keep a Devia-owned local file out of git. In a git repository the entry goes to
 * `.git/info/exclude`: it is local by definition, so Devia never creates or edits a versioned
 * `.gitignore`, and the file does not show up as a change of the user's (T-672). In a linked
 * worktree that is the COMMON git dir. Outside a repo the historical `.gitignore` is used.
 */
function appendGitignoreEntry(projectAbsPath: string, entry: string): void {
  const gitignorePath = path.join(projectAbsPath, '.gitignore');
  const gitignore = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
  if (coversEntry(gitignore)) return;

  const gitDir = commonGitDir(projectAbsPath);
  if (gitDir !== null) {
    const excludePath = path.join(gitDir, 'info', 'exclude');
    try {
      fs.mkdirSync(path.dirname(excludePath), { recursive: true });
      const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, 'utf8') : '';
      if (!coversEntry(existing)) appendLine(excludePath, existing, entry);
      return;
    } catch { /* fall through to .gitignore */ }
  }
  appendLine(gitignorePath, gitignore, entry);
}

// ── MCP permission (single source of truth) ─────────────────────────────────
//
// Devia's headless `claude -p` runtime has NO interactive permission approver,
// so an MCP server that is loaded but not allow-listed has its tools denied and
// is unusable. Rather than a per-run `--allowedTools` flag, the grant lives in
// the project's `.claude/settings.local.json` — Claude re-reads it at the start
// of every `-p` invocation, so the very next turn already sees it. Devia adding
// a server (its kanban, or one the user installs in the MCP manager) IS the
// consent step.

type JsonObject = Record<string, unknown>;

/**
 * Grant a project's local Claude settings the right to LOAD and AUTO-RUN the
 * given MCP servers. Upserts into `.claude/settings.local.json`:
 *   - `permissions.allow` gains `"mcp__<id>"` per server (whole-server approve).
 *   - when `trustProjectMcpjson` is set, `enabledMcpjsonServers` gains each id so
 *     servers declared in the project `.mcp.json` are trusted in `-p` mode.
 *     Servers delivered to Claude via `--mcp-config` are auto-trusted and do
 *     NOT need this — only project-scope `.mcp.json` servers do.
 *
 * Idempotent (writes only on change), preserves every other key, and never
 * touches permissions unrelated to MCP. A malformed existing file is left
 * untouched (Claude ignores invalid settings anyway). Ensures the file is
 * gitignored when it has to create it.
 */
export function grantClaudeMcpAccess(
  projectAbsPath: string,
  serverIds: readonly string[],
  opts: { trustProjectMcpjson?: boolean } = {},
): void {
  if (serverIds.length === 0) return;
  const settingsPath = path.join(projectAbsPath, CLAUDE_SETTINGS_REL);
  const read = readSettingsObject(settingsPath);
  if (read.kind === 'malformed') return;
  const creating = read.kind === 'absent';
  const settings: JsonObject = read.kind === 'object' ? read.data : {};

  let changed = creating;

  const permissions = isRecord(settings['permissions']) ? settings['permissions'] : {};
  const rawAllow = permissions['allow'];
  const allow: unknown[] = Array.isArray(rawAllow) ? [...rawAllow] : [];
  for (const id of serverIds) {
    const entry = `mcp__${id}`;
    if (!allow.includes(entry) && !allow.includes(`${entry}__*`)) {
      allow.push(entry);
      changed = true;
    }
  }
  permissions['allow'] = allow;
  settings['permissions'] = permissions;

  if (opts.trustProjectMcpjson && settings['enableAllProjectMcpServers'] !== true) {
    const rawTrusted = settings['enabledMcpjsonServers'];
    const trusted: unknown[] = Array.isArray(rawTrusted) ? [...rawTrusted] : [];
    for (const id of serverIds) {
      if (!trusted.includes(id) && !trusted.includes('*')) {
        trusted.push(id);
        changed = true;
      }
    }
    settings['enabledMcpjsonServers'] = trusted;
  }

  if (!changed) return;
  writeSettingsObject(settingsPath, settings);
  if (creating) appendGitignoreEntry(projectAbsPath, CLAUDE_SETTINGS_REL);
}

/**
 * Rules that let a headless `claude -p` apply run (`acceptEdits`) create its own
 * work branch and commit on it (S-60). Nothing here can delete a branch, force
 * anything, switch to an existing branch or push.
 */
export const CLAUDE_WORK_BRANCH_RULES: readonly string[] = [
  'Bash(git checkout -b*)',
  'Bash(git switch -c*)',
  'Bash(git branch --show-current)',
  'Bash(git branch --list*)',
  'Bash(git status*)',
  'Bash(git add*)',
  'Bash(git commit*)',
];

/**
 * Upserts {@link CLAUDE_WORK_BRANCH_RULES} into `permissions.allow` of the
 * project's `.claude/settings.local.json`, so `git checkout -b` is not denied for
 * lack of an interactive approver. Idempotent, preserves every other key, leaves
 * a malformed file untouched. Only call it for apply runs: `apply-yolo` already
 * skips permissions and `plan` must not create branches.
 */
export function grantClaudeWorkBranchAccess(projectAbsPath: string): void {
  const settingsPath = path.join(projectAbsPath, CLAUDE_SETTINGS_REL);
  const read = readSettingsObject(settingsPath);
  if (read.kind === 'malformed') return;
  const creating = read.kind === 'absent';
  const settings: JsonObject = read.kind === 'object' ? read.data : {};
  const permissions = isRecord(settings['permissions']) ? settings['permissions'] : {};
  const rawAllow = permissions['allow'];
  const allow: unknown[] = Array.isArray(rawAllow) ? [...rawAllow] : [];
  let changed = creating;
  for (const rule of CLAUDE_WORK_BRANCH_RULES) {
    if (!allow.includes(rule)) {
      allow.push(rule);
      changed = true;
    }
  }
  if (!changed) return;
  permissions['allow'] = allow;
  settings['permissions'] = permissions;
  writeSettingsObject(settingsPath, settings);
  if (creating) appendGitignoreEntry(projectAbsPath, CLAUDE_SETTINGS_REL);
}

/**
 * Removes the `AskUserQuestion` PreToolUse hook Devia used to install.
 *
 * Claude Code 2.1.220 dropped `AskUserQuestion` from headless runs, so the hook
 * can never fire again (S-24 replaced it with the `devia-ask` MCP server). It
 * is NOT enough to stop installing it: Devia wrote that entry into the
 * `.claude/settings.local.json` of every project it ever ran in, and left there
 * it points at a script path that may no longer exist. So this runs once per
 * run and cleans up whatever it finds — self-healing, like the install was.
 *
 * Surgical on purpose: only hooks Devia itself wrote are removed (matched by
 * {@link isDeviaAskUserQuestionCommandHook}). A hook the user added under the
 * same matcher keeps the group alive; an absent or malformed file is left
 * untouched, and the file is never created just to clean it.
 */
export function removeDeviaAskUserQuestionHook(projectAbsPath: string): void {
  const settingsPath = path.join(projectAbsPath, CLAUDE_SETTINGS_REL);
  const read = readSettingsObject(settingsPath);
  if (read.kind !== 'object') return;
  const settings = read.data;

  const hooks = settings['hooks'];
  if (!isRecord(hooks)) return;
  const preToolUse = hooks['PreToolUse'];
  if (!Array.isArray(preToolUse)) return;

  let changed = false;
  const nextPreToolUse: unknown[] = [];
  for (const entry of preToolUse) {
    if (!isRecord(entry) || entry['matcher'] !== 'AskUserQuestion') {
      nextPreToolUse.push(entry);
      continue;
    }
    const rawHooks = Array.isArray(entry['hooks']) ? entry['hooks'] : [];
    const kept = rawHooks.filter((hook) => !isDeviaAskUserQuestionCommandHook(hook));
    if (kept.length !== rawHooks.length) changed = true;
    // A group left with no hooks is noise — drop it entirely.
    if (kept.length > 0) nextPreToolUse.push({ ...entry, hooks: kept });
  }
  if (!changed) return;

  if (nextPreToolUse.length > 0) {
    hooks['PreToolUse'] = nextPreToolUse;
  } else {
    delete hooks['PreToolUse'];
  }
  if (Object.keys(hooks).length === 0) {
    delete settings['hooks'];
  }
  writeSettingsObject(settingsPath, settings);
}

function isDeviaAskUserQuestionCommandHook(hook: unknown): boolean {
  if (!isRecord(hook)) return false;
  const command = hook['command'];
  if (typeof command === 'string' && command.includes('ask-user-question-hook.js')) return true;
  const args = hook['args'];
  if (!Array.isArray(args)) return false;
  return args.some((arg) => typeof arg === 'string' && path.basename(arg) === 'ask-user-question-hook.js');
}

/**
 * Reverse of {@link grantClaudeMcpAccess}: strip the given servers' `mcp__<id>`
 * allow entries and `enabledMcpjsonServers` ids. No-op when the file is missing
 * or malformed.
 */
export function revokeClaudeMcpAccess(
  projectAbsPath: string,
  serverIds: readonly string[],
): void {
  if (serverIds.length === 0) return;
  const settingsPath = path.join(projectAbsPath, CLAUDE_SETTINGS_REL);
  const read = readSettingsObject(settingsPath);
  if (read.kind !== 'object') return;
  const settings = read.data;

  let changed = false;
  const allowToRemove = new Set(serverIds.flatMap((id) => [`mcp__${id}`, `mcp__${id}__*`]));
  const idsToRemove = new Set<string>(serverIds);

  const permissions = isRecord(settings['permissions']) ? settings['permissions'] : null;
  const rawAllow = permissions?.['allow'];
  if (permissions && Array.isArray(rawAllow)) {
    const next = rawAllow.filter((e) => typeof e !== 'string' || !allowToRemove.has(e));
    if (next.length !== rawAllow.length) { permissions['allow'] = next; changed = true; }
  }
  const rawTrusted = settings['enabledMcpjsonServers'];
  if (Array.isArray(rawTrusted)) {
    const next = rawTrusted.filter((e) => typeof e !== 'string' || !idsToRemove.has(e));
    if (next.length !== rawTrusted.length) { settings['enabledMcpjsonServers'] = next; changed = true; }
  }

  if (changed) writeSettingsObject(settingsPath, settings);
}

// ── settings.local.json read/write helpers ──────────────────────────────────

type SettingsRead =
  | { kind: 'object'; data: JsonObject }
  | { kind: 'absent' }
  | { kind: 'malformed' };

function isRecord(v: unknown): v is JsonObject {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function readSettingsObject(file: string): SettingsRead {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    // Only a missing file may be created; one that cannot be read is left alone.
    return { kind: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'malformed' };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) return { kind: 'object', data: parsed };
  } catch { /* fall through */ }
  console.warn(`[claude-defaults] ${file} is not a valid JSON object — leaving MCP permission untouched.`);
  return { kind: 'malformed' };
}

function writeSettingsObject(file: string, settings: JsonObject): void {
  try {
    // <project>/.claude/settings.local.json
    writeFileAtomic(file, JSON.stringify(settings, null, 2) + '\n', { root: path.dirname(path.dirname(file)) });
  } catch (error) {
    console.warn('[claude-defaults] settings not updated:', (error as Error).message);
  }
}
