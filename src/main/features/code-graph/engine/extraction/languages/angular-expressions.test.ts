import { describe, expect, it } from 'vitest';
import { refsOfExpression, scanTemplate } from './angular-expressions';

const refs = (expr: string, locals: string[] = []): string[] =>
  refsOfExpression(expr, 1, new Set(locals)).map((r) => `${r.owner}>${r.name}`);

describe('refsOfExpression', () => {
  it('interpolation head and chain', () => {
    expect(refs(' checkpoint().thresholdPercent ')).toEqual(['=this>checkpoint', '=this.checkpoint()>thresholdPercent']);
  });
  it('event handler call', () => {
    expect(refs("setCheckpoint({ thresholdPercent: $event })")).toEqual(['=this>setCheckpoint']);
  });
  it('safe navigation and non-null', () => {
    expect(refs('user?.name!')).toEqual(['=this>user', '=this.user>name']);
  });
  it('pipe tail ignored', () => {
    expect(refs("'x' | translate")).toEqual([]);
    expect(refs('items() | async')).toEqual(['=this>items']);
  });
  it('locals are not members', () => {
    expect(refs('r.name', ['r'])).toEqual([]);
  });
  it('this-prefixed chain', () => {
    expect(refs('this.a.b')).toEqual(['=this>a', '=this.a>b']);
  });
  it('string literal containing { and ( does not break the scan', () => {
    expect(refs("a ? '{(' : b")).toEqual(['=this>a', '=this>b']);
  });
  it('arguments and operators', () => {
    expect(refs('a() && b.c || !d')).toEqual(['=this>a', '=this>b', '=this.b>c', '=this>d']);
    expect(refs('fn(x.y, z)')).toEqual(['=this>fn', '=this>x', '=this.x>y', '=this>z']);
  });
});

describe('scanTemplate', () => {
  const names = (src: string): string[] => scanTemplate(src).expressions.map((e) => e.text.trim());

  it('finds interpolations, bindings, events and two-way bindings', () => {
    const src = '<p>{{ a }}</p>\n<x [p]="b" [(ngModel)]="c" (go)="d()" [attr.k]="e" class="plain" />\n';
    expect(names(src).sort()).toEqual(['a', 'b', 'c', 'd()', 'e']);
  });

  it('@if with else if', () => {
    expect(names('@if (a()) {\nx\n} @else if (b) {\ny\n}')).toEqual(['a()', 'b']);
  });

  it('@for introduces a local that shadows a member', () => {
    const r = scanTemplate('@for (r of routines(); track r.id) {\n{{ r.name }}\n}');
    expect(r.locals.has('r')).toBe(true);
    expect(r.locals.has('$index')).toBe(true);
    expect(r.expressions.map((e) => e.text.trim())).toContain('routines()');
  });

  it('*ngFor let and *ngIf', () => {
    const r = scanTemplate('<li *ngFor="let item of items(); trackBy: byId; let i = index" *ngIf="show"></li>');
    expect(r.locals.has('item')).toBe(true);
    expect(r.locals.has('i')).toBe(true);
    expect(r.expressions.map((e) => e.text.trim())).toEqual(expect.arrayContaining(['items()', 'show']));
  });

  it('@let and template reference variable', () => {
    const r = scanTemplate('@let total = a() + b();\n<input #box />');
    expect(r.locals.has('total')).toBe(true);
    expect(r.locals.has('box')).toBe(true);
    expect(r.expressions.map((e) => e.text.trim())).toContain('a() + b()');
  });

  it('line numbers are 1-based and survive multi-line attributes', () => {
    const r = scanTemplate('<p></p>\n<x\n  [p]="b"\n  (go)="c()"\n/>\n{{ d }}');
    const byText = new Map(r.expressions.map((e) => [e.text.trim(), e.line]));
    expect(byText.get('d')).toBe(6);
    expect(byText.get('b')).toBe(3);
    expect(byText.get('c()')).toBe(4);
  });

  it('ignores html comments', () => {
    expect(names('<!-- {{ hidden }} -->\n{{ shown }}')).toEqual(['shown']);
  });
});
