import { describe, it, expect } from 'vitest';
import {
  isAskUserTool, joinMultiSelectValues, normalizeAskUserQuestionInput, resolveAskUserQuestionAnswers, splitMultiSelectAnswer,
} from './question-ask';
import type { QuestionPrompt } from '../contracts/events';

const PET: QuestionPrompt = {
  id: 'q1',
  header: 'Mascota',
  question: '¿Prefieres perros o gatos?',
  options: [{ label: 'Perros' }, { label: 'Gatos' }],
};

const COLOR: QuestionPrompt = {
  id: 'q2',
  header: 'Color',
  question: '¿Qué color?',
  options: [{ label: 'Rojo' }, { label: 'Azul' }],
};

// S-24: the `devia_ask_user` input schema was defined to match what this
// normaliser already accepted, so the renderer needed no changes. This pins
// that contract — if the tool schema drifts, the question card breaks silently.
describe('normalizeAskUserQuestionInput — options sent as a JSON string', () => {
  it('decodes options that arrive as a JSON-encoded string (S-66)', () => {
    const normalized = normalizeAskUserQuestionInput({
      questions: [{ question: '¿Apruebas?', options: '[{"label":"Aprobar"},{"label":"Seguir planeando"}]' }],
    });
    expect(normalized.questions[0]?.options).toEqual([{ label: 'Aprobar' }, { label: 'Seguir planeando' }]);
  });

  it('decodes options encoded twice', () => {
    const inner = JSON.stringify(['Sí', 'No']);
    const normalized = normalizeAskUserQuestionInput({
      questions: [{ question: '¿Apruebas?', options: JSON.stringify(inner) }],
    });
    expect(normalized.questions[0]?.options).toEqual([{ label: 'Sí' }, { label: 'No' }]);
  });

  it('leaves options undefined when the string is not decodable', () => {
    const normalized = normalizeAskUserQuestionInput({ questions: [{ question: '¿Apruebas?', options: 'no json' }] });
    expect(normalized.questions[0]?.options).toBeUndefined();
  });
});

describe('normalizeAskUserQuestionInput — devia_ask_user payload', () => {
  it('maps the tool input verbatim, including header, multiSelect and descriptions', () => {
    const normalized = normalizeAskUserQuestionInput({
      questions: [
        {
          id: 'q-scope',
          header: 'Alcance',
          question: '¿Servidor nuevo o dentro de kanban?',
          multiSelect: true,
          options: [
            { label: 'Servidor nuevo', description: 'Más limpio' },
            { label: 'Dentro de kanban' },
          ],
        },
      ],
    });

    expect(normalized.question).toBe('¿Servidor nuevo o dentro de kanban?');
    expect(normalized.questions).toEqual([
      {
        id: 'q-scope',
        header: 'Alcance',
        question: '¿Servidor nuevo o dentro de kanban?',
        multiSelect: true,
        options: [
          { label: 'Servidor nuevo', description: 'Más limpio' },
          { label: 'Dentro de kanban' },
        ],
      },
    ]);
  });

  it('keeps every question of a multi-question call and surfaces the first', () => {
    const normalized = normalizeAskUserQuestionInput({
      questions: [
        { question: '¿A o B?', options: [{ label: 'A' }, { label: 'B' }] },
        { question: '¿C o D?', options: [{ label: 'C' }, { label: 'D' }] },
      ],
    });

    expect(normalized.questions).toHaveLength(2);
    expect(normalized.question).toBe('¿A o B?');
    expect(normalized.questions.map((q) => q.id)).toEqual(['q1', 'q2']);
  });
});

// Some models send `questions` as a JSON-encoded STRING instead of an array.
// Without tolerating it the card showed the raw JSON as the question text and
// drew no option buttons.
describe('normalizeAskUserQuestionInput — context (S-64)', () => {
  it('keeps the markdown context of a nested question', () => {
    const normalized = normalizeAskUserQuestionInput({
      questions: [{ question: '¿Apruebas?', context: '## Diseño\n- uno', options: [{ label: 'Sí' }] }],
    });
    expect(normalized.questions[0]?.context).toBe('## Diseño\n- uno');
  });

  it('keeps the context of a flat question', () => {
    const normalized = normalizeAskUserQuestionInput({ question: '¿Apruebas?', context: 'Diseño', options: ['Sí'] });
    expect(normalized.questions[0]?.context).toBe('Diseño');
  });

  it('omits context when it is blank or absent', () => {
    const blank = normalizeAskUserQuestionInput({ questions: [{ question: 'Q', context: '   ', options: ['a'] }] });
    const absent = normalizeAskUserQuestionInput({ questions: [{ question: 'Q', options: ['a'] }] });
    expect('context' in (blank.questions[0] ?? {})).toBe(false);
    expect('context' in (absent.questions[0] ?? {})).toBe(false);
  });
});

describe('normalizeAskUserQuestionInput — questions sent as a JSON string', () => {
  const payload = [{ question: '¿Qué camino?', options: [{ label: 'A', description: 'uno' }, { label: 'B' }] }];

  it('parses a stringified array of questions', () => {
    const normalized = normalizeAskUserQuestionInput({ questions: JSON.stringify(payload) });
    expect(normalized.question).toBe('¿Qué camino?');
    expect(normalized.options).toEqual([{ label: 'A', description: 'uno' }, { label: 'B' }]);
    expect(normalized.questions).toHaveLength(1);
  });

  it('parses a stringified single question object', () => {
    const normalized = normalizeAskUserQuestionInput({ questions: JSON.stringify(payload[0]) });
    expect(normalized.question).toBe('¿Qué camino?');
    expect(normalized.options).toHaveLength(2);
  });

  it('parses a doubly-stringified array', () => {
    const normalized = normalizeAskUserQuestionInput({ questions: JSON.stringify(JSON.stringify(payload)) });
    expect(normalized.question).toBe('¿Qué camino?');
  });

  it('keeps the old fallback for a string that is not JSON', () => {
    const normalized = normalizeAskUserQuestionInput({ questions: 'not json at all' });
    expect(normalized.questions).toHaveLength(1);
    expect(normalized.options).toBeUndefined();
  });

  it('keeps the old fallback for JSON that holds no question', () => {
    const normalized = normalizeAskUserQuestionInput({ questions: '[1,2,3]' });
    expect(normalized.questions).toHaveLength(1);
    expect(normalized.options).toBeUndefined();
  });
});

describe('isAskUserTool', () => {
  it('recognises every name a question tool reaches the transcript under', () => {
    for (const name of [
      'AskUserQuestion',
      'mcp__devia-ui__devia_ask_user',
      'mcp__devia-ask__devia_ask_user',
      'devia-ui_devia_ask_user',
    ]) {
      expect(isAskUserTool(name)).toBe(true);
    }
  });

  it('rejects other tools and a missing name', () => {
    expect(isAskUserTool('mcp__devia-ui__devia_todo')).toBe(false);
    expect(isAskUserTool('Bash')).toBe(false);
    expect(isAskUserTool(undefined)).toBe(false);
  });
});

describe('resolveAskUserQuestionAnswers', () => {
  it('parses Claude\'s canned "have been answered" sentence', () => {
    const result =
      'Your questions have been answered: "¿Prefieres perros o gatos?"="Perros". You can now continue with these answers in mind.';
    expect(resolveAskUserQuestionAnswers([PET], result)).toEqual({
      '¿Prefieres perros o gatos?': 'Perros',
    });
  });

  it('parses multiple Claude pairs', () => {
    const result =
      'Your questions have been answered: "¿Prefieres perros o gatos?"="Perros", "¿Qué color?"="Azul". You can now continue.';
    expect(resolveAskUserQuestionAnswers([PET, COLOR], result)).toEqual({
      '¿Prefieres perros o gatos?': 'Perros',
      '¿Qué color?': 'Azul',
    });
  });

  it('treats a raw single-question result as the answer', () => {
    expect(resolveAskUserQuestionAnswers([PET], 'Gatos')).toEqual({
      '¿Prefieres perros o gatos?': 'Gatos',
    });
  });

  it('strips the "<header>: " prefix from a single-question answer', () => {
    expect(resolveAskUserQuestionAnswers([PET], 'Mascota: Gatos')).toEqual({
      '¿Prefieres perros o gatos?': 'Gatos',
    });
  });

  it('maps "<header>: <value>" lines on multi-question raw results', () => {
    const result = 'Mascota: Perros\nColor: Rojo';
    expect(resolveAskUserQuestionAnswers([PET, COLOR], result)).toEqual({
      '¿Prefieres perros o gatos?': 'Perros',
      '¿Qué color?': 'Rojo',
    });
  });

  it('resolves lines whose header carries a colon', () => {
    const questions = [
      { header: 'Alcance', question: '¿Qué entra en la rama?' },
      { header: 'T-161: versión mínima', question: '¿Qué mínimo?' },
      { header: 'T-188: prueba gratuita', question: '¿Cómo se reparten?' },
    ];
    const result = 'Alcance: Todo\nT-161: versión mínima: Android 11\nt-188: Prueba Gratuita: 5 por dispositivo';
    expect(resolveAskUserQuestionAnswers(questions, result)).toEqual({
      '¿Qué entra en la rama?': 'Todo',
      '¿Qué mínimo?': 'Android 11',
      '¿Cómo se reparten?': '5 por dispositivo',
    });
  });

  it('prefers the longest label when one header is the start of another', () => {
    const questions = [
      { header: 'T-1', question: '¿Uno?' },
      { header: 'T-1: extra', question: '¿Dos?' },
    ];
    expect(resolveAskUserQuestionAnswers(questions, 'T-1: A\nT-1: extra: B')).toEqual({
      '¿Uno?': 'A',
      '¿Dos?': 'B',
    });
  });

  it('falls back to assigning an unlabelled multi-question answer to the first prompt', () => {
    expect(resolveAskUserQuestionAnswers([PET, COLOR], 'Perros')).toEqual({
      '¿Prefieres perros o gatos?': 'Perros',
    });
  });

  // Payload + result recorded from a real pi run (agents/pi/__fixtures__/apply.jsonl):
  // the driver hands over the MCP result's text block, i.e. the raw answer.
  it('resolves a devia_ask_user result as streamed by pi', () => {
    const { questions } = normalizeAskUserQuestionInput({
      questions: [{
        header: 'Fruta favorita',
        question: '¿Cuál es tu fruta favorita?',
        options: [{ label: 'Verde', description: 'manzana' }, { label: 'Roja', description: 'fresa' }],
      }],
    });
    expect(resolveAskUserQuestionAnswers(questions, 'Verde')).toEqual({
      '¿Cuál es tu fruta favorita?': 'Verde',
    });
  });

  it('returns {} for an empty result or no questions', () => {
    expect(resolveAskUserQuestionAnswers([PET], '   ')).toEqual({});
    expect(resolveAskUserQuestionAnswers([], 'Perros')).toEqual({});
  });
});

describe('multi-select answers with commas in the labels (T-650)', () => {
  const LABELS = ['Chat y composer', 'Proyectos, sesiones y split-view', 'Ajustes, agentes, MCP, skills, sub-agents', 'Git, Cambios y revisión', 'Kanban'];

  it('joins with ", " exactly as before when no label has a comma', () => {
    expect(joinMultiSelectValues(['Uno', 'Dos'])).toBe('Uno, Dos');
  });

  it('joins with "; " when a label has a comma, so the choices are not ambiguous', () => {
    expect(joinMultiSelectValues(['Alfa, beta y gamma', 'Delta, epsilon', 'Zeta'])).toBe('Alfa, beta y gamma; Delta, epsilon; Zeta');
  });

  it('round-trips labels that contain commas', () => {
    const picked = ['Chat y composer', 'Proyectos, sesiones y split-view', 'Ajustes, agentes, MCP, skills, sub-agents', 'Kanban'];
    const split = splitMultiSelectAnswer(joinMultiSelectValues(picked), LABELS);
    expect(split.selected.sort()).toEqual([...picked].sort());
    expect(split.rest).toBe('');
  });

  it('still reads answers saved with ", " between labels that contain commas (longest label first)', () => {
    const legacy = 'Chat y composer, Proyectos, sesiones y split-view, Git, Cambios y revisión';
    const split = splitMultiSelectAnswer(legacy, LABELS);
    expect(split.selected.sort()).toEqual(['Chat y composer', 'Git, Cambios y revisión', 'Proyectos, sesiones y split-view']);
  });

  it('keeps unmatched text as free-form rest next to the selected options', () => {
    const split = splitMultiSelectAnswer('Kanban, otra cosa mía', LABELS);
    expect(split.selected).toEqual(['Kanban']);
    expect(split.rest).toBe('otra cosa mía');
  });

  it('matches case-insensitively and does not select a label that is only a prefix of another word', () => {
    expect(splitMultiSelectAnswer('kanban', LABELS).selected).toEqual(['Kanban']);
    expect(splitMultiSelectAnswer('Kanbanes', LABELS).selected).toEqual([]);
  });
});
