import { readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';

import { parseTemplate } from '@angular/compiler';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/** Gate against user-facing text written outside the i18n files (S-107). */

/** These parse every source file: slow when the whole suite runs at once. */
const WHOLE_TREE = { timeout: 60_000 };

const ROOT = path.resolve(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer', 'app');

/** Attributes whose static value is read by a person. */
const TEXT_ATTRS = new Set([
  'placeholder', 'title', 'aria-label', 'arialabel', 'label', 'dstooltip', 'alt', 'subtitle',
  'emptytitle', 'emptymessage', 'hint', 'heading', 'tooltip', 'aria-valuetext', 'aria-description',
]);

/** Brand, product, model, protocol and key names, and literal samples: identical in every language. */
const ALLOWED = new Set<string>([
  'Devia', 'DevIA', 'OK', 'Telegram', 'Claude Code', 'Codex', 'Gemini CLI', 'OpenCode', 'Cursor Agent',
  'GitHub Copilot CLI', 'GitHub Copilot', 'Qwen Code', 'Qoder CLI', 'Grok', 'Pi', 'devia-spec.md',
  'id', 'spec', 'skill', 'Codex (solo-agent)', '✓ auth', '! auth', '? auth', '✕ SyntaxError:',
]);

/** Endonyms, prompts and definitions written for agents, and catalog data whose UI text is keyed by slug. */
const EXCLUDED_FILES = [
  'core/i18n/supported-languages.ts',
  'features/chat/chat-panel/utils/agent-handoff.util.ts',
  'features/sub-agents/catalog.ts',
  'features/mcp/catalog.ts',
];

const isTextAttr = (name: string): boolean => TEXT_ATTRS.has(name.toLowerCase()) || /arialabel$/i.test(name);

const LETTERS = /\p{L}{2,}/u;

function isHuman(text: string): boolean {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  return LETTERS.test(trimmed) && !ALLOWED.has(trimmed);
}

/** A literal inside a binding is text when it reads like a sentence, not like a key or an enum value. */
function looksLikeSentence(text: string): boolean {
  return isHuman(text) && (/[áéíóúñ¿¡]/i.test(text) || /^\p{Lu}\p{Ll}/u.test(text.trim()));
}

function htmlFindings(source: string): string[] {
  const found: string[] = [];
  const push = (text: string): void => {
    found.push(text.replace(/\s+/g, ' ').trim());
  };
  const seen = new Set<unknown>();

  const expression = (node: unknown): void => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    const n = node as Record<string, unknown>;
    const kind = (node as object).constructor.name;
    if (kind === 'BindingPipe' && n['name'] === 'translate') return;
    if (kind === 'Binary' && /^[!=<>]=?=?$/.test(String(n['operation']))) return;
    if (kind === 'LiteralPrimitive') {
      if (typeof n['value'] === 'string' && looksLikeSentence(n['value'])) push(n['value']);
      return;
    }
    for (const [key, value] of Object.entries(n)) {
      if (key === 'span' || key === 'sourceSpan' || key === 'nameSpan') continue;
      if (Array.isArray(value)) value.forEach(expression);
      else expression(value);
    }
  };

  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, any>;
    const kind = (node as object).constructor.name;
    if (kind.startsWith('Text$')  || kind === 'Text') {
      if (isHuman(String(n['value']))) push(String(n['value']));
      return;
    }
    if (kind.startsWith('BoundText')) {
      const ast = n['value']?.ast ?? n['value'];
      for (const part of (ast?.strings ?? []) as string[]) if (isHuman(part)) push(part);
      (ast?.expressions ?? []).forEach(expression);
      return;
    }
    const name = String(n['name'] ?? '').toLowerCase();
    if (name === 'svg' || name === 'style' || name === ':svg:svg' || name === 'code' || name === 'kbd') return;
    for (const attr of (n['attributes'] ?? []) as any[]) {
      if (isTextAttr(String(attr.name)) && isHuman(String(attr.value))) push(String(attr.value));
    }
    for (const input of (n['inputs'] ?? []) as any[]) {
      const bound = String(input.name).toLowerCase();
      if (isTextAttr(bound)) expression(input.value?.ast ?? input.value);
    }
    for (const key of ['children', 'branches', 'cases', 'groups']) ((n[key] ?? []) as unknown[]).forEach(visit);
    for (const key of ['empty', 'placeholder', 'loading', 'error']) {
      if (n[key] && typeof n[key] === 'object') visit(n[key]);
    }
  };

  parseTemplate(source, 'template.html', { preserveWhitespaces: false }).nodes.forEach(visit);
  return found;
}

const TEXT_PROPS = /^(label|title|message|body|description|placeholder|heading|hint|subtitle|.*Label|.*Title|.*Message)$/;
const TEXT_CALLS = /(toast\.show|\.confirm|\.notify|errorBanner\.set|error\.set|errorMessage\.set|alert)$/;

function tsFindings(source: string): string[] {
  const found: string[] = [];
  const file = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, true);

  const literalText = (node: ts.Node): string | undefined => {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isTemplateExpression(node)) {
      return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ');
    }
    return undefined;
  };

  const isUiSink = (node: ts.Node): boolean => {
    let current: ts.Node = node;
    for (;;) {
      const parent: ts.Node = current.parent;
      if (!parent) return false;
      if (ts.isPropertyAssignment(parent)) return TEXT_PROPS.test(parent.name.getText(file));
      if (ts.isCallExpression(parent)) {
        return parent.arguments[0] === current && TEXT_CALLS.test(parent.expression.getText(file));
      }
      if (ts.isConditionalExpression(parent) && parent.condition !== current) current = parent;
      else if (ts.isBinaryExpression(parent) && /^(\?\?|\|\||\+)$/.test(parent.operatorToken.getText(file))) current = parent;
      else if (ts.isParenthesizedExpression(parent)) current = parent;
      else return false;
    }
  };

  const walk = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && node.name.getText(file) === 'template') {
      const template = literalText(node.initializer);
      if (template !== undefined) {
        found.push(...htmlFindings(template));
        return;
      }
    }
    const text = literalText(node);
    if (text !== undefined && !ts.isImportDeclaration(node.parent)) {
      const spanish = /[áéíóúñ¿¡]/i.test(text) && isHuman(text);
      if (spanish || (looksLikeSentence(text) && isUiSink(node))) found.push(text.trim());
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return found;
}

export function findHardcodedText(source: string, kind: 'html' | 'ts'): string[] {
  return kind === 'html' ? htmlFindings(source) : tsFindings(source);
}

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(html|ts)$/.test(entry.name) && !/\.(spec|test|d)\.ts$/.test(entry.name) ? [full] : [];
  });
}

describe('findHardcodedText', () => {
  it.each([
    ['<span>Cerrar</span>', 'Cerrar'],
    ['<dv-button ariaLabel="Cerrar"></dv-button>', 'Cerrar'],
    ['<input placeholder="Name">', 'Name'],
    ['<b title="x yz"></b>', 'x yz'],
    ['@if (a > 0) { <p>No items yet</p> }', 'No items yet'],
    ['<p>{{ busy ? \'Saving now\' : \'\' }}</p>', 'Saving now'],
  ])('flags %s', (source, text) => {
    expect(findHardcodedText(source, 'html')).toEqual([text]);
  });

  it.each([
    "<span>{{ 'a.b' | translate }}</span>",
    '<b [title]="name"></b>',
    '<span>· 3 / 4 —</span>',
    "<p>{{ state === 'Running' ? 1 : 2 }}</p>",
  ])('ignores %s', (source) => {
    expect(findHardcodedText(source, 'html')).toEqual([]);
  });

  it.each([
    ["this.toast.show('No hay prompt', {});", 'No hay prompt'],
    ["ask({ cancelLabel: 'Cancelar' });", 'Cancelar'],
    ["this.toast.show(result.error ?? 'Error', {});", 'Error'],
  ])('flags %s', (source, text) => {
    expect(findHardcodedText(source, 'ts')).toEqual([text]);
  });

  it('ignores keys, codes and log lines', () => {
    const source = "t.instant('a.b'); console.warn('Something broke'); const kind = 'error';";

    expect(findHardcodedText(source, 'ts')).toEqual([]);
  });
});

describe('renderer has no hard-coded text', WHOLE_TREE, () => {
  it('every user-facing string goes through the i18n files', () => {
    const findings = sources(RENDERER)
      .filter((file) => !EXCLUDED_FILES.some((excluded) => file.endsWith(path.join(excluded))))
      .flatMap((file) =>
      findHardcodedText(readFileSync(file, 'utf8'), file.endsWith('.html') ? 'html' : 'ts')
        .map((text) => `${path.relative(ROOT, file)}: ${text}`),
    );

    expect(findings).toEqual([]);
  });
});

describe('renderer has no hard-coded Spanish', WHOLE_TREE, () => {
  it('not even through a variable', () => {
    const findings = sources(RENDERER)
      .filter((file) => file.endsWith('.ts') && !EXCLUDED_FILES.some((excluded) => file.endsWith(path.join(excluded))))
      .flatMap((file) =>
        findSpanishText(readFileSync(file, 'utf8'))
          .filter((text) => !AGENT_FACING_TEXT.some((allowed) => text.includes(allowed)))
          .map((text) => `${path.relative(ROOT, file)}: ${text}`),
      );

    expect(findings).toEqual([]);
  });
});

describe('UI library has no hard-coded Spanish', WHOLE_TREE, () => {
  it('components the app uses take their wording from DV_LABELS', () => {
    const used = ['atoms/spinner', 'chat-bubbles/ai-bubble', 'chat-bubbles/user-bubble', 'forms/select',
      'forms/datepicker', 'layout/alert', 'layout/dialog', 'navigation/theme-toggle/component'];
    const lib = path.join(ROOT, 'src', 'libs', 'ui', 'src', 'lib');
    const findings = sources(lib)
      .filter((file) => used.some((part) => file.split(path.sep).join('/').includes(`/lib/${part}`)))
      .flatMap((file) =>
        file.endsWith('.html')
          ? findHardcodedText(readFileSync(file, 'utf8'), 'html').filter((text) => !['Error', 'diff'].includes(text))
          : findSpanishText(readFileSync(file, 'utf8')),
      );

    expect(findings).toEqual([]);
  });
});

/** Spanish by its letters, or by a few words English never uses (for the unaccented phrases). */
const SPANISH_LETTERS = /[áéíóúñ¿¡ÁÉÍÓÚÑ]/;
const SPANISH_PHRASE = /(^| )(el|la|los|las|del|que|para|por|una|con|sin|ya|hay) |^(No se|No existe|Sin |Cancelado|Ruta |Archivo |Nombre |Carpeta |Error [a-z]+ndo )|\(sin |\bdesconocido\b|\bno configurado\b|\bpor (ti|inactividad)\b/i;

/** Text written in Spanish on purpose: prompts and notes read by agents, and dev logs. */
const AGENT_FACING = [
  // Fallback wording only: the app translates `agent_error.<code>` (agent-error-i18n.test.ts).
  'features/cli-adapters/infrastructure/explain/',
  'features/routines/',
  'features/sdd/prepare/prompts.ts',
  'shared/agent-transcript-logger.ts',
  'domain/attachment.ts',
  'domain/handoff.ts',
  'domain/conversation-replay.ts',
  'domain/auto-mode.ts',
  'domain/language.ts',
];
// Text appended to a prompt, and the plain copy of a decided plan (the card itself is translated).
const AGENT_FACING_TEXT = ['## Mensaje actual del usuario', 'Traspaso de sesión', 'Contexto del usuario:', 'Plan aprobado (sin preguntar)', 'modelo desconocido'];

export function findSpanishText(source: string): string[] {
  const file = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText(file).startsWith('console.')) return;
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      const text = node.text.trim();
      if (SPANISH_LETTERS.test(text) || SPANISH_PHRASE.test(text)) found.push(text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('main process has no hard-coded Spanish', WHOLE_TREE, () => {
  it('flags accented and unaccented sentences, not log lines', () => {
    expect(findSpanishText("fail('Petición'); fail('Sin directorio'); console.warn('falló'); const k = 'del';")).toEqual([
      'Petición',
      'Sin directorio',
    ]);
  });

  it('every user-facing message goes through mainText', () => {
    const findings = [...sources(path.join(ROOT, 'src', 'main')), ...sources(path.join(ROOT, 'src', 'shared'))]
      .filter((file) => !AGENT_FACING.some((part) => file.split(path.sep).join('/').includes(part)))
      .flatMap((file) =>
        findSpanishText(readFileSync(file, 'utf8'))
          .filter((text) => !AGENT_FACING_TEXT.some((allowed) => text.startsWith(allowed)))
          .map((text) => `${path.relative(ROOT, file)}: ${text}`),
      );

    expect(findings).toEqual([]);
  });
});
