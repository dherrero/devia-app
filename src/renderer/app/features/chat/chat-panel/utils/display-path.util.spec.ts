import { describe, expect, it } from 'vitest';
import { fullProjectPath, shortenPath } from './display-path.util';

describe('fullProjectPath (T-668)', () => {
  it('joins the workspace root and the relative project path', () => {
    expect(fullProjectPath('/tmp/devia-qa-projects', 'tienda-qa')).toBe('/tmp/devia-qa-projects/tienda-qa');
    expect(fullProjectPath('/tmp/ws/', 'a/b')).toBe('/tmp/ws/a/b');
  });
  it('keeps an already absolute path and handles Windows roots', () => {
    expect(fullProjectPath('/x', '/abs/proj')).toBe('/abs/proj');
    expect(fullProjectPath('C:\\Users\\me\\ws', 'proj')).toBe('C:\\Users\\me\\ws\\proj');
    expect(fullProjectPath('C:\\ws', 'D:\\other\\proj')).toBe('D:\\other\\proj');
  });
  it('falls back to the project path without a root', () => {
    expect(fullProjectPath('', 'proj')).toBe('proj');
  });
});

describe('shortenPath (T-668)', () => {
  it('leaves a short path untouched, never inventing a ~/', () => {
    expect(shortenPath('/Volumes/Disco/ws/tienda-qa')).toBe('/Volumes/Disco/ws/tienda-qa');
  });
  it('keeps the tail of a long path behind an ellipsis', () => {
    const out = shortenPath('/Volumes/Disco externo/proyectos/clientes/2026/tienda-qa-con-nombre-largo');
    expect(out.startsWith('…')).toBe(true);
    expect(out.endsWith('tienda-qa-con-nombre-largo')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(45);
  });
  it('truncates a single very long segment from its start', () => {
    const out = shortenPath('x'.repeat(100));
    expect(out.length).toBeLessThanOrEqual(45);
    expect(out.startsWith('…')).toBe(true);
  });
});
