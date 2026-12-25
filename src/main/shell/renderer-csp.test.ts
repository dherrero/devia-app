import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

describe('renderer index.html CSP (T-674)', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../../renderer/index.html'), 'utf8');
  const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';

  it('declares a CSP', () => {
    expect(csp).not.toBe('');
  });

  it('only lets images come from local sources', () => {
    const img = /img-src ([^;]+)/.exec(csp)?.[1] ?? '';
    expect(img).toContain("'self'");
    expect(img).not.toMatch(/https?:|\*/);
  });

  it('blocks plugins and base hijacking', () => {
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  it.each(['default-src', 'media-src', 'style-src', 'font-src', 'connect-src'])('%s names no remote origin', (directive) => {
    const value = new RegExp(`(?:^|; )${directive} ([^;]+)`).exec(csp)?.[1] ?? '';
    expect(value).toContain("'self'");
    expect(value).not.toMatch(/https:|\*(?!\s|$)|(?:^|\s)\*|http:\/\/(?!localhost)/);
  });

  it('allows no form submission', () => {
    expect(csp).toContain("form-action 'none'");
  });
});
