import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { navigationVerdict, strandedAppRoute } from './navigation-policy';

const index = pathToFileURL('/opt/devia app/dist/renderer/browser/index.html').href;
const dir = index.replace(/index\.html$/, '');

describe('navigationVerdict', () => {
  const packaged = { appUrl: index };

  it('lets the app reload its own page, with or without hash and query', () => {
    for (const url of [index, `${index}#/panel`, `${index}?x=1`]) {
      expect(navigationVerdict(url, packaged)).toBe('allow');
    }
  });

  it.each([
    'file:///tmp/x.html',
    `${dir}README.md`,
    `${dir}src/app.ts`,
    `${dir}#a`,
    'data:text/html,<script>1</script>',
    'javascript:alert(1)',
    'vscode://file/etc/passwd',
    'not a url',
  ])('blocks %s', (url) => {
    expect(navigationVerdict(url, packaged)).toBe('deny');
  });

  it.each(['https://example.com/a', 'http://localhost:3000', 'mailto:a@b.c', 'tel:123'])(
    'opens %s outside the window',
    (url) => expect(navigationVerdict(url, packaged)).toBe('external'),
  );

  it('allows the dev server origin only when one is configured', () => {
    const dev = { appUrl: 'http://localhost:4300' };
    expect(navigationVerdict('http://localhost:4300/index.html', dev)).toBe('allow');
    expect(navigationVerdict('http://localhost:4301/', dev)).toBe('external');
    expect(navigationVerdict('file:///tmp/x.html', dev)).toBe('deny');
  });
});

describe('strandedAppRoute', () => {
  it('returns the route of a reload that landed on the app folder', () => {
    expect(strandedAppRoute(`${dir}#/chat`, { appUrl: index })).toBe('/chat');
    expect(strandedAppRoute(dir, { appUrl: index })).toBe('');
  });

  it.each([index, `${dir}src/app.ts`, 'file:///tmp/', 'https://example.com/', 'not a url'])(
    'ignores %s',
    (url) => expect(strandedAppRoute(url, { appUrl: index })).toBeNull(),
  );

  it('does nothing for the dev server', () => {
    expect(strandedAppRoute('http://localhost:4300/', { appUrl: 'http://localhost:4300' })).toBeNull();
  });
});
