import { readFileSync } from 'node:fs';
import * as path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  extractMissing,
  flatten,
  mergeTranslations,
  placeholdersOf,
  serialize,
  type FlatMap,
  type JsonDoc,
} from './i18n-keys';

const REF = {
  chat: { send: 'Send', queued: 'Queued at #{{pos}}' },
  panes: { close: 'Close' },
};

describe('flatten', () => {
  it('walks to string leaves in document order', () => {
    expect(flatten(REF)).toEqual({
      'chat.send': 'Send',
      'chat.queued': 'Queued at #{{pos}}',
      'panes.close': 'Close',
    });
  });

  it('ignores non-string leaves instead of stringifying them', () => {
    expect(flatten({ a: 1, b: true, c: null, d: ['x'], e: 'ok' })).toEqual({ e: 'ok' });
  });
});

describe('placeholdersOf', () => {
  it('collects names, deduplicated and sorted', () => {
    expect(placeholdersOf('{{b}} and {{a}} and {{b}} again')).toEqual(['a', 'b']);
  });

  it('tolerates inner spacing', () => {
    expect(placeholdersOf('{{ count }}')).toEqual(['count']);
  });

  it('returns nothing for plain text', () => {
    expect(placeholdersOf('no placeholders here')).toEqual([]);
  });
});

describe('extractMissing', () => {
  it('returns only what the language lacks, in reference order', () => {
    const lang = { chat: { send: 'Enviar' } };

    expect(Object.keys(extractMissing(REF, lang))).toEqual(['chat.queued', 'panes.close']);
  });

  it('is empty for a complete language', () => {
    expect(extractMissing(REF, REF)).toEqual({});
  });

  it('is stable: extracting twice gives an identical document', () => {
    const lang = { chat: { send: 'Enviar' } };

    expect(serialize(extractMissing(REF, lang))).toBe(serialize(extractMissing(REF, lang)));
  });
});

describe('mergeTranslations', () => {
  const lang = (): JsonDoc => ({ chat: { send: 'Enviar' } });

  it('writes the translations into the nested document', () => {
    const result = mergeTranslations(REF, lang(), {
      'chat.queued': 'En cola en el #{{pos}}',
      'panes.close': 'Cerrar',
    });

    expect(result.errors).toEqual([]);
    expect(result.applied).toEqual(['chat.queued', 'panes.close']);
    expect(result.doc).toEqual({
      chat: { send: 'Enviar', queued: 'En cola en el #{{pos}}' },
      panes: { close: 'Cerrar' },
    });
  });

  it('never mutates the document it was given', () => {
    const original = lang();
    mergeTranslations(REF, original, { 'panes.close': 'Cerrar' });

    expect(original).toEqual({ chat: { send: 'Enviar' } });
  });

  it('leaves already-translated keys untouched', () => {
    const result = mergeTranslations(REF, lang(), { 'panes.close': 'Cerrar' });

    expect((result.doc?.['chat'] as JsonDoc)['send']).toBe('Enviar');
  });

  describe('refuses the WHOLE merge — a partial write is harder to undo', () => {
    it('when a key is not part of the extract', () => {
      const result = mergeTranslations(REF, lang(), {
        'panes.close': 'Cerrar',
        'chat.send': 'Ya traducida',
      });

      expect(result.doc).toBeUndefined();
      expect(result.applied).toEqual([]);
      expect(result.errors.join(' ')).toContain('chat.send');
      expect(result.errors.join(' ')).toContain('wrong file');
    });

    it('when a key does not exist in the reference at all', () => {
      const result = mergeTranslations(REF, lang(), { 'ghost.key': 'x' });

      expect(result.doc).toBeUndefined();
      expect(result.errors.join(' ')).toContain('ghost.key');
    });

    it('when a placeholder was lost in translation', () => {
      const result = mergeTranslations(REF, lang(), { 'chat.queued': 'En cola' });

      // A lost interpolation is broken text on screen, not a typo.
      expect(result.doc).toBeUndefined();
      expect(result.errors[0]).toContain('chat.queued');
      expect(result.errors[0]).toContain('placeholders differ');
    });

    it('when a placeholder was renamed', () => {
      const result = mergeTranslations(REF, lang(), { 'chat.queued': 'En cola en el #{{posicion}}' });

      expect(result.doc).toBeUndefined();
      expect(result.errors[0]).toContain('placeholders differ');
    });

    it('when a value is not a string', () => {
      const result = mergeTranslations(REF, lang(), { 'panes.close': 3 as unknown as string });

      expect(result.doc).toBeUndefined();
      expect(result.errors[0]).toContain('expected a string');
    });
  });

  it('accepts a placeholder moved to a different position', () => {
    const result = mergeTranslations(REF, lang(), { 'chat.queued': '#{{pos}} en la cola' });

    expect(result.errors).toEqual([]);
    expect(result.applied).toEqual(['chat.queued']);
  });

  it('skips blanks instead of failing — a partial delivery still lands', () => {
    const result = mergeTranslations(REF, lang(), {
      'chat.queued': '   ',
      'panes.close': 'Cerrar',
    });

    expect(result.errors).toEqual([]);
    expect(result.applied).toEqual(['panes.close']);
    expect(result.skipped).toEqual(['chat.queued']);
    // An empty string would render as blank UI, so it must not be written.
    expect((result.doc?.['chat'] as JsonDoc)['queued']).toBeUndefined();
  });
});

describe('round trip against the real files', () => {
  const DIR = path.resolve(__dirname, '..', 'src', 'renderer', 'assets', 'i18n');
  const read = (lang: string): JsonDoc =>
    JSON.parse(readFileSync(path.join(DIR, `${lang}.json`), 'utf8')) as JsonDoc;

  it('extracts the real gap for a shipped language', () => {
    // `de` was completed by T-698; `fr` still carries the whole S-27 backlog and stands in for the rest.
    const missing = extractMissing(read('en'), read('fr'));

    // Measured 2026-08-01. If this drifts, a batch landed (raise it) or a key
    // was added untranslated (the parity gate should have caught it).
    // 269: +4 for the auto-continue switch and banner (es/en only).
    // 293: +24 for the starter kit settings tab and first-run card (es/en only).
    // 303: +10 for the code graph screen (es/en only; T-513 translates).
    // 352: +49 for the code graph empty state, progress and toolbar (es/en only; T-513 translates).
    // 356: +4 plural forms (_plural) for the code graph counts (es/en only; T-513 translates).
    // 358: +2 for the code graph canvas "older nodes collapsed" notice (es/en only; T-513 translates).
    // 413: +55 for the interactive graph canvas (es/en only; T-513 translates).
    // 417: +4 for the graph canvas reload announcement and legend rows (es/en only; T-513 translates).
    // 488: +71 for the graph search, filters and node detail panel (es/en only; T-513 translates).
    // 293: T-513 translated every codeGraph key into the nine locales (-195); what is
    // left is the pre-existing S-27 backlog, none of it under codeGraph.
    // 300: +7 for the footer agent picker (es/en only; S-27 translates).
    // 302: +2 for the pane-scoped wording of the agent picker (es/en only; S-27 translates).
    // 308: +6 for the cross-agent workers block in Settings (es/en only; S-27 translates).
    // 308: the assign-agents card's 9 keys (ui_tools is a protected namespace) are translated in every language.
    // 320: +12 for the cross-agent worker bubble (es/en only; S-27 translates).
    // 344 → see S-54: +51 for the agent error card (es/en only; S-27 translates).
    // 371: both lines of work merged (353 on dev + 18 from cross-agent).
    // 373: +2 for the MCP env show/hide toggle (es/en only; S-27 translates).
    // 376: +3 for the agent Test verdicts (es/en only; S-27 translates).
    // 379: +3 for the MCP status badge (es/en only; S-27 translates).
    // 384: +1 radio label of the default agent (T-678).
    // 379 → 383 (S-12 bugs, es/en only; S-27 translates): +1 duplicate project name hint, +2 close-pane
    //   dirty-worktree modal, +1 interrupted-run marker. tool_summary.canceled is a protected key,
    //   translated in every language, so it adds no gap.
    // 383 → 385: +2 sdd.event.verified / verification_failed (S-68, es/en only; S-27 translates).
    // 385 → 406: +21 for the task verification settings, card badge and receipt (S-68, es/en only; S-27 translates).
    // 406 → 412: +6 for the dual-review receipt on tasks (S-69, es/en only; S-27 translates).
    // 412 → 421: +9 for the dual review settings (S-69, es/en only; S-27 translates).
    // 421 → 422: +1 for the reviewed range on the dual-review receipt (S-69, es/en only; S-27 translates).
    // 422 → 426: +4 for the checkpoint settings block (S-70, es/en only; S-27 translates).
    // 494 → 495: +1 set_default_agent, the agent radio in Settings > Execution (T-678, es/en only; S-27 translates).
    // 514 → 494: -20 when the memory approval queue was removed (S-95).
    // 495 → 514: +19 for the Claude login dialog (S-80, es/en only; S-27 translates).
    // 493 → 495: +2 for the expired Claude login explanation (S-80, es/en only; S-27 translates).
    // 470 → 473: +3 audit rule texts (S-72 review fixes).
    // 445 → 470: +25 for the install audit texts (S-72, es/en only; S-27 translates).
    // 442 → 445: +3 for the guard messages in the thread (S-71, es/en only; S-27 translates).
    // 432 → 442: +10 for the guards block in Settings (S-71, es/en only; S-27 translates).
    // 426 → 432: +6 for the checkpoint banner (S-70, es/en only; S-27 translates). The plan card keys live in the protected ui_tools namespace, translated in every language.
    // 495 → 517: +22 (T-698). 22 hard-coded Spanish strings of Settings moved into modals.settings_ui (es/en/de; the other eight languages fall back to English for them), and German completed.
    // 517 → 534: +17 for kanban export/import (S-97, es/en only; S-27 translates).
    // 534 → 661: +127 hard-coded renderer strings moved into en/es (S-107; translated in the same branch).
    expect(Object.keys(missing).length).toBe(841);
    expect(Object.keys(missing).filter((key) => key.startsWith('codeGraph.'))).toEqual([]);
  });

  it('extracts nothing for the complete language', () => {
    expect(extractMissing(read('en'), read('es'))).toEqual({});
  });

  it('merging an UNTRANSLATED extract changes nothing at all', () => {
    // Everything blank → every key skipped → the document must come back
    // byte-identical, including key order.
    const before = read('de');
    const blanks: FlatMap = {};
    for (const key of Object.keys(extractMissing(read('en'), before))) blanks[key] = '';

    const result = mergeTranslations(read('en'), before, blanks);

    expect(result.errors).toEqual([]);
    expect(result.applied).toEqual([]);
    expect(serialize(result.doc)).toBe(serialize(before));
  });

  it('serialises in the shape the files already use', () => {
    const raw = readFileSync(path.join(DIR, 'es.json'), 'utf8');

    expect(serialize(read('es'))).toBe(raw);
  });
});
