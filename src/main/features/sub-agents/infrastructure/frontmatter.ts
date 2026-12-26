/**
 * Sub-agent Markdown frontmatter parser + renderer (#275).
 *
 * Wider than the skill parser (`src/main/shared/skill-frontmatter.ts`)
 * because sub-agents carry arrays (`tools`), numbers (`maxTurns`)
 * and a boolean (`readonly`). Inputs come from agent-native files
 * (Claude, Cursor, Gemini) as well as Devia's own
 * `.devia/sub-agents/<name>.md`, so the parser tolerates both the
 * comma-separated string form Claude uses for `tools` and the YAML
 * array form Cursor + Gemini accept.
 *
 * No external YAML dependency — the surface we accept is small.
 */

export interface SubAgentFrontmatter {
  name?: string;
  description?: string;
  /** Tools as a normalised array. The raw can be either
   *  `tools: Read, Write` (Claude) or `tools: [Read, Write]` (Cursor). */
  tools?: string[];
  model?: string;
  maxTurns?: number;
  readonly?: boolean;
  /** Devia-managed marker (used by the writer to recognise its own
   *  files on re-sync). Missing → user/imported file. */
  devia_managed?: boolean;
  /** Devia source-of-truth field: which CLIs this sub-agent should
   *  materialise into. Optional in the on-disk file. */
  agents?: string[];
  /** Lines of keys Devia does not know (hooks, color…), kept verbatim. */
  extra?: string[];
}

const FRONT_RE = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/;

export interface ParsedSubAgentFile {
  readonly frontmatter: SubAgentFrontmatter;
  /** Body after the second `---` line. */
  readonly body: string;
}

export function parseSubAgentFile(raw: string): ParsedSubAgentFile {
  const m = FRONT_RE.exec(raw);
  if (!m || !m[1]) return { frontmatter: {}, body: raw };
  const fm = parseFrontmatterBlock(m[1]);
  const body = raw.slice(m[0].length).replace(/^\r?\n/, '');
  return { frontmatter: fm, body };
}

export function renderSubAgentFile(
  fm: SubAgentFrontmatter,
  body: string,
): string {
  const lines: string[] = ['---'];
  if (fm.name) lines.push(`name: ${quoteIfNeeded(fm.name)}`);
  if (fm.description) lines.push(`description: ${quoteIfNeeded(fm.description)}`);
  if (fm.tools && fm.tools.length > 0) lines.push(`tools: ${fm.tools.join(', ')}`);
  if (fm.model) lines.push(`model: ${quoteIfNeeded(fm.model)}`);
  if (typeof fm.maxTurns === 'number') lines.push(`maxTurns: ${fm.maxTurns}`);
  if (fm.readonly === true) lines.push('readonly: true');
  if (fm.devia_managed) lines.push('devia_managed: true');
  if (fm.agents && fm.agents.length > 0) {
    lines.push(`agents: [${fm.agents.join(', ')}]`);
  }
  lines.push(...(fm.extra ?? []));
  lines.push('---');
  lines.push('');
  return lines.join('\n') + body.replace(/^\n+/, '');
}

// ─── internals ────────────────────────────────────────────────────

/** A top-level key line with the indented (or list) lines that belong to it. */
function entriesOf(block: string): string[][] {
  const entries: string[][] = [];
  for (const line of block.split(/\r?\n/)) {
    const current = entries[entries.length - 1];
    if (current && (/^(\s|-)/.test(line) || line === '')) current.push(line);
    else if (line.trim() && !line.startsWith('#')) entries.push([line]);
  }
  return entries;
}

/** `|` keeps the lines, `>` folds them into one. */
function textOf(value: string, rest: readonly string[]): string {
  if (!/^[|>][+-]?$/.test(value)) return unquote(value);
  const indent = Math.min(...rest.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return rest.map((l) => l.slice(indent)).join(value.startsWith('|') ? '\n' : ' ').trim();
}

function listOf(value: string, rest: readonly string[]): string[] {
  if (value) return parseList(value);
  return rest.map((l) => l.trim()).filter((l) => l.startsWith('-')).map((l) => unquote(l.slice(1).trim())).filter(Boolean);
}

function parseFrontmatterBlock(block: string): SubAgentFrontmatter {
  const out: SubAgentFrontmatter = {};
  for (const [first = '', ...rest] of entriesOf(block)) {
    const eq = first.indexOf(':');
    if (eq < 0) continue;
    const key = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!key) continue;

    switch (key) {
      case 'name':
      case 'description':
      case 'model':
        out[key] = textOf(value, rest);
        break;
      case 'tools':
        out.tools = listOf(value, rest);
        break;
      case 'agents':
        out.agents = listOf(value, rest);
        break;
      case 'maxTurns': {
        const n = Number(unquote(value));
        if (Number.isFinite(n)) out.maxTurns = n;
        break;
      }
      case 'readonly':
        out.readonly = unquote(value).toLowerCase() === 'true';
        break;
      case 'devia_managed':
        out.devia_managed = unquote(value).toLowerCase() === 'true';
        break;
      default:
        (out.extra ??= []).push(first, ...rest);
        break;
    }
  }
  return out;
}

/**
 * Accepts both `Read, Write` and `[Read, Write]`. Returns the
 * trimmed token list; empty input → []. Unquoted, simple.
 */
function parseList(raw: string): string[] {
  if (!raw) return [];
  const stripped = raw.startsWith('[') && raw.endsWith(']')
    ? raw.slice(1, -1)
    : raw;
  return stripped
    .split(',')
    .map((t) => unquote(t.trim()))
    .filter((t) => t.length > 0);
}

function unquote(s: string): string {
  if (s.length >= 2) {
    const first = s.charCodeAt(0);
    const last = s.charCodeAt(s.length - 1);
    if (first === 34 && last === 34) {
      // What `quoteIfNeeded` writes is JSON, escapes included.
      try { return JSON.parse(s) as string; } catch { return s.slice(1, -1); }
    }
    if (first === 39 && last === 39) return s.slice(1, -1);
  }
  return s;
}

function quoteIfNeeded(value: string): string {
  if (value.length === 0) return '""';
  // Quote when the value contains characters YAML would interpret —
  // colons, square brackets, leading/trailing whitespace, etc.
  if (/[:[\]{}#&*!|>'"%@`,\n]/.test(value) || /^\s|\s$/.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}
