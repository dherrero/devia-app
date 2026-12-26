/**
 * The preload runs for every document the window loads, so the window must never
 * leave the app's own page: a link in agent output (or a dropped file) would hand
 * the whole `window.devia` bridge to that page.
 */
export type NavigationVerdict = 'allow' | 'external' | 'deny';

const OUTSIDE_RE = /^(https?|mailto|tel):/i;

export function navigationVerdict(url: string, app: { appUrl: string }): NavigationVerdict {
  let target: URL;
  let own: URL;
  try {
    target = new URL(url);
    own = new URL(app.appUrl);
  } catch {
    return 'deny';
  }
  const isOwn = own.protocol === 'file:'
    ? target.protocol === 'file:' && target.host === own.host && target.pathname === own.pathname
    : target.origin === own.origin;
  if (isOwn) return 'allow';
  return OUTSIDE_RE.test(url) ? 'external' : 'deny';
}

/**
 * The hash router turns `index.html` into `<folder>/#/route`, so reloading the
 * window asks for a folder. Returns that route so the page can be loaded again.
 */
export function strandedAppRoute(url: string, app: { appUrl: string }): string | null {
  try {
    const target = new URL(url);
    const own = new URL(app.appUrl);
    if (own.protocol !== 'file:' || target.protocol !== 'file:' || target.host !== own.host) return null;
    return target.pathname === new URL('.', own).pathname ? target.hash.slice(1) : null;
  } catch {
    return null;
  }
}
