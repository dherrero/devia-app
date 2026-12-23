import { describe, expect, it } from 'vitest';
import { extractTemplateTags } from './angular-template';

describe('extractTemplateTags', () => {
  it('extracts custom element tags', () => {
    const r = extractTemplateTags('<div>\n  <ds-cg-action-error [message]="m"></ds-cg-action-error>\n</div>\n');
    expect(r.tags.map((t) => [t.name, t.line])).toEqual([['ds-cg-action-error', 2]]);
  });

  it('ignores html comments and plain tags', () => {
    const r = extractTemplateTags('<!-- <ds-old></ds-old> -->\n<span class="x">a</span>\n<ds-new></ds-new>');
    expect(r.tags.map((t) => t.name)).toEqual(['ds-new']);
  });

  it('counts a tag used twice once per line', () => {
    const r = extractTemplateTags('<ds-a></ds-a>\n<p></p>\n<ds-a></ds-a>');
    expect(r.tags.map((t) => t.line)).toEqual([1, 3]);
  });

  it('reads attribute names including binding and structural forms, skipping plain html ones', () => {
    const r = extractTemplateTags('<button appTooltip [dsBtn]="x" *appIf="y" class="c" data-x="1" (click)="go()">b</button>');
    expect(r.attrs.map((a) => a.name)).toEqual(['appTooltip', 'dsBtn', 'appIf']);
  });
});
