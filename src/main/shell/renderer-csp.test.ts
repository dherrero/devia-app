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
});
