/**
 * Auto run-mode detection from the user's message intent. Two symmetric,
 * opt-out behaviours, both pure so they unit-test in isolation:
 *
 * - `detectsPlanIntent` — a planning/analysis verb ("plan", "analiza",
 *   "analyse"…) switches the session to `plan` when it is NOT already there.
 * - `detectsApplyIntent` — an execution verb ("ejecuta", "run", "implement"…)
 *   switches the session to `apply`, but ONLY from `plan` (apply/yolo are left
 *   untouched — `reconcileMode` enforces that guard).
 *
 * Shared by the desktop composer and the Telegram router so both surfaces
 * follow the same rule. Multilingual: triggers across every UI language the
 * app ships (see `core/i18n/supported-languages.ts`).
 */

import type { RunMode } from './run-capabilities';

/** Lowercases and removes Latin/Cyrillic combining accents so "Analyse"/
 *  "análisis" normalise alike. Devanagari/Arabic marks are outside the
 *  stripped range and pass through untouched. */
function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/**
 * Matches a normalized message against leading-WORD prefixes (space-separated
 * scripts: Latin, Cyrillic, Devanagari, Arabic) and CJK leading substrings
 * (Chinese has no word spacing). Only the FIRST word / leading characters are
 * inspected, so a keyword buried mid-sentence never triggers.
 */
/** Pronouns glued with a hyphen to an imperative: fes-ho, fais-le, mach-es, run-it. */
const CLITICS = ['ho', 'lo', 'la', 'le', 'li', 'los', 'las', 'les', 'me', 'te', 'se', 'nos', 'it', 'es', 'moi', 'toi', 'y'] as const;

function matchesLeading(
  text: string,
  wordPrefixes: readonly string[],
  leadingSubstrings: readonly string[],
  exactWords: readonly string[] = [],
): boolean {
  const normalized = normalize(text).trim();
  if (!normalized) return false;
  const firstWord = normalized.split(/\s+/)[0] ?? '';
  if (wordPrefixes.some((prefix) => firstWord.startsWith(prefix))) return true;
  // Whole-word match for Latin verbs: "run" must not match "runtime", nor
  // "haz" "hazard". Surrounding punctuation is ignored, and so is a hyphenated CLITIC
  // ("fes-ho", "fais-le") — but only a real one: "run-time" or "haz-algo" are other words.
  const trimmed = firstWord.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const dash = trimmed.indexOf('-');
  const bare = dash === -1 ? trimmed : ((CLITICS as readonly string[]).includes(trimmed.slice(dash + 1)) ? trimmed.slice(0, dash) : trimmed);
  if (bare && exactWords.includes(bare)) return true;
  return leadingSubstrings.some((lead) => normalized.startsWith(lead));
}

// ── Plan / analyse intent ────────────────────────────────────────────────

const PLAN_INTENT_PREFIXES = [
  'plan', // es/en/ca/fr/de/pt — plan, planifica, planea, planifie, plane, planeja
  'analy', // en/fr/de — analyze, analyse, analysis, analyser, analysiere
  'anali', // es/it/pt/ca — analiza, analizza, analisa, analitza, analisi, anàlisi
  'pian', // it — piano, pianifica, pianificare
  'план', // ru — план, планируй, планировать
  'сплан', // ru — спланируй
  'анализ', // ru — анализ, анализируй
  'проанализ', // ru — проанализируй
  'योजना', // hi — plan
  'विश्लेषण', // hi — analysis/analyze
  'خط', // ar — خطة / خطط (plan/planning)
  'حلل', // ar — analyze
  'تحليل', // ar — analysis
] as const;

const PLAN_INTENT_LEADING = [
  '计划', // zh — plan
  '规划', // zh — planning
  '分析', // zh — analyze
] as const;

/** True when the message signals a plan/analysis intent in any supported
 *  language. */
export function detectsPlanIntent(text: string): boolean {
  return matchesLeading(text, PLAN_INTENT_PREFIXES, PLAN_INTENT_LEADING);
}

// ── Apply / execute intent ───────────────────────────────────────────────

/** Latin-script execute verbs, matched as WHOLE words (see `matchesLeading`):
 *  a prefix match would turn "Runtime error…" or "Hazard…" in plan mode
 *  into a silent switch to a writing mode. */
const APPLY_INTENT_WORDS = [
  // es
  'ejecuta', 'ejecutalo', 'ejecutar', 'ejecuten', 'aplica', 'aplicalo', 'aplicar',
  'implementa', 'implementalo', 'implementar', 'realiza', 'realizalo', 'realizar',
  'ejecutemos', 'ejecuten', 'ejecutadlo', 'implementemos', 'aplicad', 'procedamos', 'proceda',
  'procede', 'proceder', 'lanza', 'lanzalo', 'lanzar', 'haz', 'hazlo', 'hacerlo',
  // en
  'execute', 'run', 'apply', 'implement', 'proceed',
  // ca
  'executa', 'executar', 'implementa', 'realitza', 'fes',
  // it
  'eseguilo', 'applicalo', 'implementalo', 'faglielo',
  'esegui', 'eseguire', 'applica', 'implementare', 'realizza', 'procedi', 'fai', 'fallo',
  // pt
  'prossegue', 'faz', 'faca', 'fazer',
  // fr
  'executez', 'appliquez', 'faites', 'lancez', 'realisez', 'implementez',
  'applique', 'appliquer', 'implemente', 'implementer', 'realise', 'realiser',
  'lance', 'lancer', 'fais', 'executer',
  // de
  'fuhre', 'fuhren', 'ausfuhren', 'ausfuhre', 'wende', 'implementiere', 'mach', 'mache',
] as const;

const APPLY_INTENT_PREFIXES = [
  'выполн', // ru — выполни, выполнить
  'примен', // ru — примени
  'реализ', // ru — реализуй
  'сдела', // ru — сделай
  'запуст', // ru — запусти
  'चलाओ', // hi — run
  'लागू', // hi — apply
  'करो', // hi — do
  'कार्यान्वित', // hi — execute/implement
  'نفذ', // ar — execute
  'نفّذ', // ar — execute (with shadda)
  'طبق', // ar — apply
  'شغل', // ar — run
] as const;

const APPLY_INTENT_LEADING = [
  '执行', // zh — execute
  '运行', // zh — run
  '应用', // zh — apply
  '实现', // zh — implement
  '做', // zh — do
] as const;

/** "Make a plan" opens with an execute verb but asks for a plan: the verb, up
 *  to one courtesy word, an INDEFINITE article and the noun. "Haz el plan"
 *  means carry it out, so definite articles do not count. */
const PLAN_REQUEST_RE =
  /^(?:haz|fais(?:-moi)?|fes|fai|fammi|faz|faca|mach|mache)(?:\s+(?:me|mir|bitte|primero|antes))?\s+(?:un|una|une|uno|um|uma|ein|eine|einen)(?:\s+\p{L}+)?\s+(?:pla|plan|plano|piano|planning|planung|planificacion|planificacio|planification|pianificazione|planejamento|analisis|analisi|analise|analyse|analyze)(?![\p{L}\p{N}])/u;

/** Russian has no articles and Chinese no word spacing. */
const PLAN_REQUEST_OTHER_RE = /^(?:сдела\p{L}*\s+(?:план|анализ)|做(?:一?[个份])?(?:计划|规划|分析))/u;

/** True when the message signals an execute/apply intent in any supported
 *  language. The caller only acts on it while in `plan` mode. */
export function detectsApplyIntent(text: string): boolean {
  const request = normalize(text).replace(/^[^\p{L}\p{N}]+/u, '');
  if (PLAN_REQUEST_RE.test(request) || PLAN_REQUEST_OTHER_RE.test(request)) return false;
  return matchesLeading(text, APPLY_INTENT_PREFIXES, APPLY_INTENT_LEADING, APPLY_INTENT_WORDS);
}

// ── Combined intent ──────────────────────────────────────────────────────

export type ModeIntent = 'plan' | 'apply';

/**
 * The run-mode intent a message signals, or `null` when none. Plan wins over
 * apply (only the leading word is inspected, so the two never co-occur in
 * practice — the precedence is just a deterministic tie-break). Used by the
 * reactive composer detection to drive the mode switch as the user types.
 */
export function detectModeIntent(text: string): ModeIntent | null {
  if (detectsPlanIntent(text)) return 'plan';
  if (detectsApplyIntent(text)) return 'apply';
  return null;
}

/**
 * The mode a message should switch the session to, or `null` to leave it as is.
 * - plan intent → `plan`, unless already there.
 * - apply intent → `apply`, but ONLY from `plan`; `apply`/`apply-yolo` are
 *   deliberately left untouched.
 */
export function reconcileMode(current: RunMode, text: string): RunMode | null {
  const intent = detectModeIntent(text);
  if (intent === 'plan' && current !== 'plan') return 'plan';
  if (intent === 'apply' && current === 'plan') return 'apply';
  return null;
}
