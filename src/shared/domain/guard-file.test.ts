import { describe, expect, it } from 'vitest';

import { parseGuardFile } from './guard-file';

const valid = `---
id: no-prod-deploy
kind: shell
action: stop
pattern: "kubectl .* --context prod"
---
Production is deployed from CI only.
`;

describe('parseGuardFile', () => {
  it('reads a valid rule', () => {
    expect(parseGuardFile(valid, 'a.md')).toEqual({
      rule: {
        id: 'no-prod-deploy',
        kind: 'shell',
        action: 'stop',
        pattern: 'kubectl .* --context prod',
        description: 'Production is deployed from CI only.',
        builtin: false,
      },
    });
  });

  it('takes quoted values literally (a regex backslash is not an escape) and trailing comments after unquoted ones', () => {
    const r = parseGuardFile(`---\nid: x\nkind: file_write   # shell | file_write\naction: warn\npattern: "\\.sql$"\n---\n`, 'a.md');
    expect(r.rule?.pattern).toBe('\\.sql$');
    expect(r.rule?.kind).toBe('file_write');
  });

  it('accepts CRLF, a BOM and single quotes', () => {
    const text = `\uFEFF---\r\nid: x\r\nkind: shell\r\naction: warn\r\npattern: 'drop\\s+table'\r\n---\r\nwhy\r\n`;
    expect(parseGuardFile(text, 'a.md').rule?.pattern).toBe('drop\\s+table');
  });

  it('without a body the description is generic; with control characters or a long body it is cleaned and capped', () => {
    expect(parseGuardFile(`---\nid: x\nkind: shell\naction: warn\npattern: foo\n---\n`, 'a.md').rule?.description).toBe('Project rule x');
    const body = `bad\u0000\u001b[31m text\nline two ${'y'.repeat(400)}`;
    const d = parseGuardFile(`---\nid: x\nkind: shell\naction: warn\npattern: foo\n---\n${body}`, 'a.md').rule?.description ?? '';
    expect(d.length).toBeLessThanOrEqual(300);
    // eslint-disable-next-line no-control-regex
    expect(/[\u0000-\u001f\u007f]/.test(d)).toBe(false);
  });

  it.each([
    ['no frontmatter', 'id: x\nkind: shell\n'],
    ['empty file', ''],
    ['frontmatter never closed', '---\nid: x\nkind: shell\naction: warn\npattern: foo\n'],
    ['missing id', '---\nkind: shell\naction: warn\npattern: foo\n---\n'],
    ['bad id (uppercase)', '---\nid: Bad\nkind: shell\naction: warn\npattern: foo\n---\n'],
    ['bad id (path)', '---\nid: ../x\nkind: shell\naction: warn\npattern: foo\n---\n'],
    ['id too long', `---\nid: ${'a'.repeat(49)}\nkind: shell\naction: warn\npattern: foo\n---\n`],
    ['missing kind', '---\nid: x\naction: warn\npattern: foo\n---\n'],
    ['bad kind', '---\nid: x\nkind: file_read\naction: warn\npattern: foo\n---\n'],
    ['bad action', '---\nid: x\nkind: shell\naction: kill\npattern: foo\n---\n'],
    ['missing pattern', '---\nid: x\nkind: shell\naction: warn\n---\n'],
    ['unknown key', '---\nid: x\nkind: shell\naction: warn\npattern: foo\nenabled: false\n---\n'],
    ['duplicate key', '---\nid: x\nid: y\nkind: shell\naction: warn\npattern: foo\n---\n'],
    ['unsafe pattern', '---\nid: x\nkind: shell\naction: warn\npattern: "(a+)+"\n---\n'],
    ['invalid pattern', '---\nid: x\nkind: shell\naction: warn\npattern: "["\n---\n'],
    ['pattern too long', `---\nid: x\nkind: shell\naction: warn\npattern: "${'a'.repeat(201)}"\n---\n`],
    ['a line that is not key: value', '---\nid x\nkind: shell\naction: warn\npattern: foo\n---\n'],
  ])('rejects %s, with an error and without throwing', (_name, text) => {
    const r = parseGuardFile(text, 'a.md');
    expect(r.rule).toBeUndefined();
    expect(typeof r.error).toBe('string');
    expect((r.error ?? '').length).toBeGreaterThan(0);
  });

  it('an error never repeats the content of the file', () => {
    const secret = 'sk-SECRETVALUE1234567890';
    const r = parseGuardFile(`---\nid: x\nkind: shell\naction: warn\npattern: "(${secret}+)+"\n---\n`, 'a.md');
    expect(r.error).toBeDefined();
    expect(r.error).not.toContain('SECRETVALUE');
  });

  it('never throws on garbage input', () => {
    for (const bad of [null, undefined, 5, {}, [], '\u0000\u0000', '---\n---\n']) {
      expect(() => parseGuardFile(bad as unknown as string, 'a.md')).not.toThrow();
    }
  });
});
