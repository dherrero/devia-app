import { extendChain } from '../type-facts';

// Template expression scanner (S-44 CG-M4b). `@angular/compiler` is a devDependency and cannot be
// loaded by the packaged main process, so templates are scanned by hand: just enough to find which
// component members an interpolation, binding, handler or control-flow block reads.
// Documented limits: locals (`let x`, `@for (x of …)`, `@let`, `#ref`) are file-wide, not block-scoped
// (a shadowed name is never linked); pipes and inline `template:` strings are not read.

export interface TemplateRef {
  name: string;
  line: number;
  /** TypeExpr of the receiver the name is a member of: `=this`, `=this.checkpoint()`. */
  owner: string;
}

export interface ScannedTemplate {
  expressions: Array<{ text: string; line: number }>;
  locals: Set<string>;
}

const KEYWORDS: ReadonlySet<string> = new Set([
  'true', 'false', 'null', 'undefined', 'typeof', 'in', 'of', 'let', 'as', 'track', 'void', 'new', 'if', 'else', 'async',
  '$event', '$implicit', '$index', '$count', '$first', '$last', '$even', '$odd', '$any', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Date',
]);
const FOR_LOCALS = ['$index', '$count', '$first', '$last', '$even', '$odd'];

function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

function lineAt(source: string, offset: number): number {
  let n = 1;
  for (let i = 0; i < offset && i < source.length; i++) if (source[i] === '\n') n++;
  return n;
}

/** Offset of the bracket closing the one at `open`, skipping quoted strings; -1 when unbalanced. */
function matching(text: string, open: number): number {
  const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
  const stack: string[] = [];
  let quote = '';
  for (let i = open; i < text.length; i++) {
    const c = text[i] ?? '';
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (pairs[c]) stack.push(pairs[c] as string);
    else if (c === ')' || c === '}' || c === ']') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

function addLet(clause: string, locals: Set<string>): string {
  // `let x of items; trackBy: f; let i = index` → expression `items`, locals x, i
  const parts = clause.split(';');
  let expression = parts[0] ?? '';
  const m = /^\s*let\s+([\w$]+)\s+of\s+([\s\S]*)$/.exec(expression);
  if (m) {
    locals.add(m[1] as string);
    expression = m[2] as string;
  }
  for (const p of parts.slice(1)) for (const l of p.matchAll(/let\s+([\w$]+)/g)) locals.add(l[1] as string);
  return expression;
}

export function scanTemplate(source: string): ScannedTemplate {
  const text = source.replace(/<!--[\s\S]*?-->/g, blank);
  const expressions: Array<{ text: string; line: number }> = [];
  const locals = new Set<string>(['$event', '$implicit']);
  const push = (expr: string, offset: number): void => {
    if (expr.trim() !== '') expressions.push({ text: expr, line: lineAt(text, offset) });
  };

  // {{ interpolation }}
  for (let i = text.indexOf('{{'); i >= 0; i = text.indexOf('{{', i + 2)) {
    const end = text.indexOf('}}', i + 2);
    if (end < 0) break;
    push(text.slice(i + 2, end), i + 2);
  }

  // Control flow: @if (…) {  @else if (…)  @for (x of xs; track …)  @switch (…)  @case (…)  @let x = …;
  for (const m of text.matchAll(/@(if|else\s+if|for|switch|case)\s*\(/g)) {
    const open = (m.index ?? 0) + m[0].length - 1;
    const close = matching(text, open);
    if (close < 0) continue;
    const inner = text.slice(open + 1, close);
    if (m[1] === 'for') {
      const f = /^\s*([\w$]+)\s+of\s+([\s\S]*)$/.exec(inner);
      if (!f) continue;
      locals.add(f[1] as string);
      for (const l of FOR_LOCALS) locals.add(l);
      const [list, ...rest] = (f[2] as string).split(';');
      push(list ?? '', open + 1);
      for (const r of rest) {
        const t = /^\s*track\s+([\s\S]*)$/.exec(r);
        if (t) push(t[1] as string, open + 1);
        for (const l of r.matchAll(/([\w$]+)\s*=\s*\$/g)) locals.add(l[1] as string);
      }
    } else push(inner, open + 1);
  }
  for (const m of text.matchAll(/@let\s+([\w$]+)\s*=\s*([^;]*);/g)) {
    locals.add(m[1] as string);
    push(m[2] as string, m.index ?? 0);
  }

  // Opening tags: attributes with expressions, `#ref` variables.
  for (const tag of text.matchAll(/<[a-zA-Z][\w-]*((?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?)>/g)) {
    const base = (tag.index ?? 0) + tag[0].length - tag[1]!.length - 1;
    const attrs = tag[1] ?? '';
    for (const a of attrs.matchAll(/\s(\[\(?[^\s=\]]+\)?\]|\([^\s=)]+\)|\*[\w$]+|#[\w$]+)(?:\s*=\s*("([^"]*)"|'([^']*)'))?/g)) {
      const name = a[1] ?? '';
      const value = a[3] ?? a[4];
      const at = base + (a.index ?? 0);
      if (name.startsWith('#')) {
        locals.add(name.slice(1));
        continue;
      }
      if (value === undefined) continue;
      push(name.startsWith('*') ? addLet(value, locals) : value, at);
    }
  }
  return { expressions, locals };
}

/** Member references of one expression: every `a.b().c` chain whose head is not a local. */
export function refsOfExpression(expr: string, line: number, locals: ReadonlySet<string>): TemplateRef[] {
  const out: TemplateRef[] = [];
  const text = stripStrings(cutPipes(expr));
  scanChains(text, line, locals, out);
  return out;
}

function stripStrings(text: string): string {
  return text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, (s) => ' '.repeat(s.length));
}

/** Drops `| pipe:arg` tails at nesting depth 0 (`||` is an operator, not a pipe). */
function cutPipes(expr: string): string {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i] ?? '';
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === '|' && depth === 0 && expr[i + 1] !== '|' && expr[i - 1] !== '|') return expr.slice(0, i);
  }
  return expr;
}

const IDENT_START = /[A-Za-z_$]/;
const IDENT = /[\w$]/;

function scanChains(text: string, line: number, locals: ReadonlySet<string>, out: TemplateRef[]): void {
  let i = 0;
  while (i < text.length) {
    const c = text[i] ?? '';
    if (!IDENT_START.test(c) || (i > 0 && (IDENT.test(text[i - 1] ?? '') || text[i - 1] === '.'))) {
      i++;
      continue;
    }
    // identifier chain
    const segs: Array<{ name: string; call: boolean }> = [];
    let j = i;
    let argsText: string[] = [];
    for (;;) {
      let k = j;
      while (k < text.length && IDENT.test(text[k] ?? '')) k++;
      const name = text.slice(j, k);
      segs.push({ name, call: false });
      j = k;
      while (text[j] === '!' && text[j + 1] !== '=') j++;
      if (text[j] === '(') {
        const close = matching(text, j);
        if (close < 0) break;
        (segs[segs.length - 1] as { call: boolean }).call = true;
        argsText.push(text.slice(j + 1, close));
        j = close + 1;
      }
      while (text[j] === '!' && text[j + 1] !== '=') j++;
      const next = text[j] === '?' && text[j + 1] === '.' ? j + 2 : text[j] === '.' ? j + 1 : -1;
      if (next < 0 || !IDENT_START.test(text[next] ?? '')) break;
      j = next;
    }
    const before = text.slice(0, i).trimEnd();
    const after = text.slice(j).trimStart();
    const isKey = after.startsWith(':') && (before.endsWith('{') || before.endsWith(','));
    const head = segs[0]?.name ?? '';
    if (!isKey && head !== '' && !KEYWORDS.has(head)) {
      let skip = 0;
      let owner = '=this';
      if (head === 'this') skip = 1;
      else if (locals.has(head)) skip = segs.length;
      if (skip === 0 || head === 'this') {
        for (const s of segs.slice(skip)) {
          out.push({ name: s.name, line, owner });
          owner = extendChain(owner, s.name, s.call);
        }
      }
    }
    for (const a of argsText) scanChains(stripStrings(a), line, locals, out);
    argsText = [];
    i = Math.max(j, i + 1);
  }
}
