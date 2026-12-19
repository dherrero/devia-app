import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { AUDIT_RULE_IDS } from '../src/shared/domain/install-audit';

const root = path.resolve(__dirname, '..', 'src', 'renderer', 'assets', 'i18n');
const get = (obj: unknown, dotted: string): unknown => dotted.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe('install audit texts (S-72)', () => {
  for (const lang of ['en', 'es']) {
    it(`${lang} has a text for every audit rule and the generic ones`, () => {
      const json = JSON.parse(fs.readFileSync(path.join(root, `${lang}.json`), 'utf8')) as unknown;
      const keys = [
        ...AUDIT_RULE_IDS.map((id) => `modals.install_audit.rule_${id.replace(/-/g, '_')}`),
        'modals.install_audit.rule_unknown', 'modals.install_audit.heading', 'modals.install_audit.intro',
        'modals.install_audit.level_warn', 'modals.install_audit.level_severe', 'modals.install_audit.ack_label',
        'modals.install_audit.confirm', 'modals.install_audit.back', 'modals.install_audit.blocked_note',
      ];
      const missing = keys.filter((k) => typeof get(json, k) !== 'string');
      expect(missing).toEqual([]);
    });
  }
});
