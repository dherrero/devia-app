import type { QuestionOption, QuestionPrompt } from '../contracts/events';

export interface NormalizedAskUserQuestion {
  question: string;
  options?: QuestionOption[];
  questions: QuestionPrompt[];
}

/**
 * Every name a question tool reaches the transcript under. The transcript must
 * render all of them as the answered-question record: since S-24 the agent asks
 * through Devia's MCP tool, and matching only `AskUserQuestion` left every
 * answer buried as a generic tool card. OpenCode prefixes MCP tools as
 * `<server>_<tool>`; the S-24 `devia-ask` server survives in old sessions.
 */
const ASK_USER_TOOL_NAMES: ReadonlySet<string> = new Set([
  'AskUserQuestion',
  'mcp__devia-ui__devia_ask_user',
  'mcp__devia-ask__devia_ask_user',
  'devia-ui_devia_ask_user',
]);

export function isAskUserTool(name: string | undefined): boolean {
  return name !== undefined && ASK_USER_TOOL_NAMES.has(name);
}

export function normalizeAskUserQuestionInput(input: unknown): NormalizedAskUserQuestion {
  const fallback = stringifyFallback(input);
  if (input !== null && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    const nested = normalizeNestedQuestions(obj['questions']);
    if (nested.length > 0) {
      return {
        question: nested[0]?.question ?? fallback,
        ...(nested[0]?.options !== undefined && { options: nested[0].options }),
        questions: nested,
      };
    }

    const flat = normalizeQuestionObject(obj, 0);
    if (flat) {
      return {
        question: flat.question,
        ...(flat.options !== undefined && { options: flat.options }),
        questions: [flat],
      };
    }
  }

  if (typeof input === 'string' && input.trim()) {
    return { question: input, questions: [{ question: input }] };
  }

  return { question: fallback, questions: [{ question: fallback }] };
}

/**
 * Some models send `questions` as a JSON-encoded string (sometimes twice over)
 * instead of an array. Decode it, so the card gets its question and options
 * instead of the raw JSON; anything that does not decode stays as it was.
 */
function coerceQuestionsValue(value: unknown): unknown {
  let current = value;
  for (let depth = 0; depth < 2 && typeof current === 'string'; depth += 1) {
    try {
      current = JSON.parse(current);
    } catch {
      return value;
    }
  }
  if (current !== null && typeof current === 'object' && !Array.isArray(current)) return [current];
  return current;
}

function normalizeNestedQuestions(raw: unknown): QuestionPrompt[] {
  const value = coerceQuestionsValue(raw);
  if (!Array.isArray(value)) return [];
  const questions: QuestionPrompt[] = [];
  value.forEach((entry, index) => {
    if (entry !== null && typeof entry === 'object') {
      const normalized = normalizeQuestionObject(entry as Record<string, unknown>, index);
      if (normalized) questions.push(normalized);
    }
  });
  return questions;
}

function normalizeQuestionObject(obj: Record<string, unknown>, index: number): QuestionPrompt | null {
  const question = readString(obj, 'question') ?? readString(obj, 'prompt') ?? readString(obj, 'text');
  if (!question) return null;

  const header = readString(obj, 'header') ?? readString(obj, 'title');
  const id = readString(obj, 'id') ?? readString(obj, 'name') ?? `q${index + 1}`;
  const options = normalizeQuestionOptions(obj['options'] ?? obj['choices']);
  const multiSelect = obj['multiSelect'] === true || obj['multiple'] === true;
  const context = readString(obj, 'context');

  return {
    id,
    ...(header !== undefined && { header }),
    question,
    ...(context !== undefined && { context }),
    ...(options !== undefined && { options }),
    ...(multiSelect && { multiSelect }),
  };
}

function normalizeQuestionOptions(raw: unknown): QuestionOption[] | undefined {
  // Models that stringify `questions` stringify `options` too (S-66).
  let value = raw;
  for (let depth = 0; depth < 2 && typeof value === 'string'; depth += 1) {
    try {
      value = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const options: QuestionOption[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      const label = entry.trim();
      if (label) options.push({ label });
      continue;
    }
    if (entry === null || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const label = readString(obj, 'label') ?? readString(obj, 'text') ?? readString(obj, 'value');
    if (!label) continue;
    const description = readString(obj, 'description') ?? readString(obj, 'hint');
    options.push(description ? { label, description } : { label });
  }
  return options.length > 0 ? options : undefined;
}

/**
 * Join the picked labels of a multi-select answer for the agent (T-650). The usual
 * separator is ", ", but when a label itself contains a comma that cannot tell where
 * one choice ends ("Alfa, beta" + "Gamma" vs three labels), so the choices are then
 * separated by "; ". Without commas inside labels the text is exactly what it used to be.
 */
export function joinMultiSelectValues(values: readonly string[]): string {
  return values.some((value) => value.includes(',')) ? values.join('; ') : values.join(', ');
}

/**
 * Split a multi-select answer back into the options it picked (T-650). The known labels
 * are matched longest-first, separated by ", " or "; ", so labels that contain commas
 * survive, and answers saved before the "; " separator existed keep resolving. Whatever
 * matches no label comes back in `rest` (free-form text).
 */
export function splitMultiSelectAnswer(
  answer: string,
  labels: readonly string[],
): { selected: string[]; rest: string } {
  let remaining = answer.trim();
  const selected: string[] = [];
  const ordered = [...labels].sort((a, b) => b.length - a.length);
  const lower = (text: string): string => text.toLowerCase();
  let progressed = true;
  while (remaining.length > 0 && progressed) {
    progressed = false;
    for (const label of ordered) {
      if (selected.includes(label) || label.length === 0) continue;
      if (!lower(remaining).startsWith(lower(label))) continue;
      const after = remaining.slice(label.length);
      if (after.length === 0 || /^\s*[,;]\s*/.test(after)) {
        selected.push(label);
        remaining = after.replace(/^\s*[,;]\s*/, '');
        progressed = true;
        break;
      }
    }
  }
  return { selected, rest: remaining.trim() };
}

/**
 * Resolve the per-question answers recorded in an AskUserQuestion tool result
 * so the transcript can re-render the answered question card after the fact.
 *
 * Two result shapes reach the renderer:
 *  - The raw answer the user submitted, which is what Devia's own `devia-ui`
 *    MCP server returns as the tool result (one `<header>: <values>` line per
 *    question on multi-prompt submits).
 *  - LEGACY: Claude Code used to execute `AskUserQuestion` itself and return a
 *    canned sentence — `Your questions have been answered: "<q>"="<a>"…`. That
 *    tool is gone from headless runs (S-24), so no NEW transcript contains it,
 *    but sessions already on disk do and are re-rendered when reopened. Keep
 *    the parser.
 */
export function resolveAskUserQuestionAnswers(
  questions: readonly QuestionPrompt[],
  rawResult: string,
): Record<string, string> {
  const result = rawResult.trim();
  if (!result || questions.length === 0) return {};

  const claudePairs = parseClaudeAnsweredPairs(result);
  if (claudePairs) return claudePairs;

  if (questions.length === 1) {
    const question = questions[0];
    return question ? { [question.question]: stripPromptLabel(result, question) } : {};
  }

  const answers: Record<string, string> = {};
  // Headers may carry a colon ("T-161: …"), so lines are matched against the known labels, longest first.
  const labels = questions
    .flatMap((question) =>
      [question.question, question.header].flatMap((label) =>
        label ? [{ prefix: `${label.toLowerCase()}:`, question }] : [],
      ),
    )
    .sort((a, b) => b.prefix.length - a.prefix.length);

  for (const line of result.split(/\r?\n/)) {
    const text = line.trim();
    const match = labels.find(({ prefix }) => text.toLowerCase().startsWith(prefix));
    if (!match) continue;
    const value = text.slice(match.prefix.length).trim();
    if (value) answers[match.question.question] = value;
  }

  if (Object.keys(answers).length === 0) {
    const first = questions[0];
    if (first) answers[first.question] = stripPromptLabel(result, first);
  }
  return answers;
}

function parseClaudeAnsweredPairs(result: string): Record<string, string> | null {
  if (!/\bhave been answered\b/i.test(result)) return null;
  const answers: Record<string, string> = {};
  const pairRe = /"([^"]+)"="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pairRe.exec(result)) !== null) {
    const question = match[1];
    if (question !== undefined && match[2] !== undefined) answers[question] = match[2];
  }
  return Object.keys(answers).length > 0 ? answers : null;
}

function stripPromptLabel(answer: string, question: QuestionPrompt): string {
  for (const label of [question.header, question.question]) {
    if (!label) continue;
    const prefix = `${label}:`;
    if (answer.toLowerCase().startsWith(prefix.toLowerCase())) {
      return answer.slice(prefix.length).trim();
    }
  }
  return answer;
}

function readString(obj: Record<string, unknown>, key: string): string | undefined {
  const value = obj[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function stringifyFallback(input: unknown): string {
  if (typeof input === 'string') return input;
  try {
    const json = JSON.stringify(input);
    if (typeof json === 'string') return json;
  } catch {
    // Fall through to String(input) below.
  }
  return String(input);
}
