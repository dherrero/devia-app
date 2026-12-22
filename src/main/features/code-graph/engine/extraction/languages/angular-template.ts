import type { FileExtraction, LanguageExtractor } from '../extractor';
import { ExtractionBuilder } from '../extractor';
import { refsOfExpression, scanTemplate } from './angular-expressions';

// Angular component templates (S-44 CG-M4a), read as text: no HTML grammar, so no new wasm. Only
// WHICH components a template uses is extracted (custom-element tags and attribute names); bindings,
// `@if/@for` and expressions are CG-M4b.

export interface TemplateUse {
  name: string;
  line: number;
  col: number;
}

const COMMENT = /<!--[\s\S]*?-->/g;
const OPEN_TAG = /<([a-zA-Z][\w-]*)((?:\s+(?:"[^"]*"|'[^']*'|[^>"'])*)?)>/g;
/** Plain HTML attributes: never a component selector, so they would only add unresolved refs. */
const PLAIN_ATTRS: ReadonlySet<string> = new Set([
  'attr', 'class', 'id', 'style', 'type', 'href', 'src', 'alt', 'title', 'name', 'value', 'for', 'placeholder', 'disabled', 'checked',
  'readonly', 'role', 'tabindex', 'target', 'rel', 'width', 'height', 'colspan', 'rowspan', 'lang', 'dir', 'hidden', 'draggable',
  'autofocus', 'required', 'min', 'max', 'step', 'rows', 'cols', 'maxlength', 'pattern', 'action', 'method', 'accept', 'selected',
  'multiple', 'label', 'click', 'change', 'input', 'keydown', 'keyup', 'submit', 'focus', 'blur', 'mouseenter', 'mouseleave',
]);

const ATTR = /(?:^|\s)\[?\(?\*?([A-Za-z][\w-]*)/g;

function blank(text: string): string {
  return text.replace(/[^\n]/g, ' ');
}

/** Custom-element tags (a `-` in the name) and every attribute name, with their positions. */
export function extractTemplateTags(source: string): { tags: TemplateUse[]; attrs: TemplateUse[] } {
  const clean = source.replace(COMMENT, blank);
  const lineStarts = [0];
  for (let i = 0; i < clean.length; i++) if (clean[i] === '\n') lineStarts.push(i + 1);
  const where = (offset: number): { line: number; col: number } => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((lineStarts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col: offset - (lineStarts[lo] ?? 0) };
  };
  const tags: TemplateUse[] = [];
  const attrs: TemplateUse[] = [];
  for (const m of clean.matchAll(OPEN_TAG)) {
    const name = m[1] ?? '';
    const index = m.index ?? 0;
    if (name.includes('-')) tags.push({ name, ...where(index + 1) });
    const rest = (m[2] ?? '').replace(/"[^"]*"|'[^']*'/g, '""');
    for (const a of rest.matchAll(ATTR)) {
      const at = (a.index ?? 0) + (a[0].length - (a[1] ?? '').length);
      const attr = a[1] ?? '';
      if (PLAIN_ATTRS.has(attr) || attr.startsWith('data-') || attr.startsWith('aria-')) continue;
      attrs.push({ name: attr, ...where(index + 1 + name.length + at) });
    }
  }
  return { tags, attrs };
}

function extractText(relPath: string, source: string): FileExtraction {
  const rows = source.split('\n').length - 1;
  const b = new ExtractionBuilder(relPath, 'html', { endPosition: { row: rows } });
  const { tags, attrs } = extractTemplateTags(source);
  const seen = new Set<string>();
  const add = (u: TemplateUse): void => {
    const key = `${u.name}\0${u.line}`;
    if (seen.has(key)) return;
    seen.add(key);
    b.addRef(b.file.id, u.name, 'references', { startPosition: { row: u.line - 1, column: u.col } }, { selector: 'true' });
  };
  tags.forEach(add);
  attrs.forEach(add);
  // CG-M4b: component members read by interpolations, bindings, handlers and control flow.
  const scanned = scanTemplate(source);
  const members = new Set<string>();
  for (const e of scanned.expressions) {
    for (const r of refsOfExpression(e.text, e.line, scanned.locals)) {
      const key = `${r.owner}\0${r.name}\0${r.line}`;
      if (members.has(key)) continue;
      members.add(key);
      b.addRef(b.file.id, r.name, 'references', { startPosition: { row: r.line - 1, column: 0 } }, { tpl: 'true', ownerType: r.owner });
    }
  }
  return b.result;
}

export const angularTemplateExtractor: LanguageExtractor = {
  language: 'html',
  extensions: ['.component.html'],
  extract: () => {
    throw new Error('html is read as text; use extractText');
  },
  extractText,
};
