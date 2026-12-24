import { describe, it, expect } from 'vitest';
import type { RemoteCard } from '../../../../shared/domain/remote-card';
import {
  decodeAction,
  encodeAction,
  newCallbackToken,
  renderStep,
} from './card-keyboard';
import { testTranslator } from '../../../shared/i18n/testing';

const { t } = testTranslator();

const single: RemoteCard = {
  tool: 'ask_user',
  steps: [
    {
      question: '¿Qué enfoque seguimos?',
      options: [
        { label: 'A', answer: 'A' },
        { label: 'B', answer: 'B' },
      ],
      multiSelect: false,
      other: true,
    },
  ],
};

describe('renderStep', () => {
  it('yields one button per option plus Other', () => {
    const { keyboard, text } = renderStep('abc123', single, 0, t);
    expect(text).toBe('¿Qué enfoque seguimos?');
    expect(keyboard.map((r) => r[0]?.text)).toEqual(['A', 'B', t('telegram.card.other')]);
  });

  it('never lets callback_data exceed 64 bytes, even with long multibyte labels', () => {
    const long = '日本語のとても長いラベル'.repeat(20);
    const card: RemoteCard = {
      tool: 'ask_user',
      steps: [{ question: 'q', options: Array.from({ length: 30 }, () => ({ label: long, answer: long })), multiSelect: true, other: true }],
    };
    const { keyboard } = renderStep(newCallbackToken(), card, 0, t);
    for (const row of keyboard) for (const b of row) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
  });

  it('shows ✅ for selected options and a Submit row on multiSelect', () => {
    const card: RemoteCard = { ...single, steps: [{ ...(single.steps[0] as RemoteCard['steps'][number]), multiSelect: true }] };
    const { keyboard } = renderStep('tok', card, 0, t, new Set([1]));
    expect(keyboard[0]?.[0]?.text).toBe('⬜ A');
    expect(keyboard[1]?.[0]?.text).toBe('✅ B');
    expect(keyboard.some((r) => r[0]?.text === t('telegram.card.submit'))).toBe(true);
  });

  it('keeps the full question and writes out long or described options in the text', () => {
    const label = 'x'.repeat(80);
    const card: RemoteCard = {
      tool: 'ask_user',
      steps: [{ question: 'Pregunta completa y larga', options: [{ label, description: 'detalle', answer: label }], multiSelect: false, other: false }],
    };
    const { text, keyboard } = renderStep('tok', card, 0, t);
    expect(text).toContain('Pregunta completa y larga');
    expect(text).toContain(`1. ${label} — detalle`);
    expect(Array.from(keyboard[0]?.[0]?.text ?? '').length).toBeLessThanOrEqual(40);
  });

  it('marks progress when the card has several steps', () => {
    const card: RemoteCard = { tool: 'ask_user', steps: [single.steps[0], single.steps[0]] as RemoteCard['steps'] };
    expect(renderStep('t', card, 1, t).text.startsWith('(2/2) ')).toBe(true);
  });
});

describe('callback_data codec', () => {
  it('round-trips every action', () => {
    for (const action of [
      { kind: 'option', index: 3 },
      { kind: 'toggle', index: 0 },
      { kind: 'submit' },
      { kind: 'other' },
    ] as const) {
      expect(decodeAction(encodeAction('abc123', 2, action))).toEqual({ token: 'abc123', step: 2, action });
    }
  });

  it('rejects anything that is not ours', () => {
    expect(decodeAction('')).toBeNull();
    expect(decodeAction('abc:1:zz')).toBeNull();
    expect(decodeAction('ABC:1:o1')).toBeNull();
  });
});
