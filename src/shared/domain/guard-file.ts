import { isSafePattern, type GuardAction, type GuardRule } from './guards';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const KEYS = new Set(['id', 'kind', 'action', 'pattern']);
const MAX_DESCRIPTION = 300;

export interface ParsedGuardFile {
  rule?: GuardRule;
  /** What is wrong, in words. Never repeats the content of the file. */
  error?: string;
}

/** Quoted values are taken literally (a regex backslash is not an escape); an unquoted one loses a trailing `# comment`. */
function unquote(raw: string): string {
  const v = raw.trim();
  if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0]) return v.slice(1, -1);
  const hash = v.search(/\s#/);
  return (hash >= 0 ? v.slice(0, hash) : v).trim();
}

function cleanDescription(body: string, id: string): string {
  // eslint-disable-next-line no-control-regex
  const flat = body.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (flat.length === 0) return `Project rule ${id}`;
  return flat.length > MAX_DESCRIPTION ? flat.slice(0, MAX_DESCRIPTION) : flat;
}

/**
 * Parses one project rule file (`.devia/guards/*.md`) strictly: frontmatter
 * with exactly the keys `id`, `kind`, `action`, `pattern`, then free text.
 * Anything off is an error, never a guess. Pure and never throws.
 */
export function parseGuardFile(text: string, fileName: string): ParsedGuardFile {
  void fileName;
  if (typeof text !== 'string') return { error: 'the file is not text' };
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') return { error: 'it must start with a --- frontmatter line' };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) return { error: 'the frontmatter is never closed with ---' };

  const fields = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) return { error: 'a frontmatter line is not "key: value"' };
    const key = line.slice(0, colon).trim();
    if (!KEYS.has(key)) return { error: `unknown key "${key.slice(0, 32)}"` };
    if (fields.has(key)) return { error: `the key "${key}" appears twice` };
    fields.set(key, unquote(line.slice(colon + 1)));
  }

  const id = fields.get('id') ?? '';
  if (!ID_RE.test(id)) return { error: 'id must be lowercase letters, digits and dashes (1 to 48 characters)' };
  const kind = fields.get('kind');
  if (kind !== 'shell' && kind !== 'file_write') return { error: 'kind must be shell or file_write' };
  const action = fields.get('action');
  if (action !== 'warn' && action !== 'stop') return { error: 'action must be warn or stop' };
  const pattern = fields.get('pattern');
  if (pattern === undefined || pattern.length === 0) return { error: 'pattern is missing' };
  if (!isSafePattern(pattern)) {
    return { error: 'pattern is invalid, longer than 200 characters or could backtrack badly (a repeated group with a quantifier or an alternation inside)' };
  }

  return {
    rule: {
      id,
      kind,
      action: action as GuardAction,
      pattern,
      description: cleanDescription(lines.slice(end + 1).join('\n'), id),
      builtin: false,
    },
  };
}
