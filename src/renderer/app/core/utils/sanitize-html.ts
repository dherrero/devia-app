import { blockRemoteImages } from './block-remote-images';

/** The subset of DOMPurify the renderer uses (loaded globally by angular.json). */
export interface HtmlPurifier {
  sanitize(html: string, config?: { FORBID_TAGS: string[]; FORBID_ATTR: string[] }): string;
}

// Agent output and registry documents are untrusted. DOMPurify's defaults keep
// tags that fetch on their own (media, stylesheets) or imitate the app (styles,
// forms), so those go too.
const FORBIDDEN = {
  FORBID_TAGS: ['style', 'form', 'textarea', 'select', 'option', 'video', 'audio', 'source', 'track', 'picture', 'dialog'],
  FORBID_ATTR: ['style', 'action', 'formaction', 'poster', 'background', 'ping'],
};

/** Task lists keep their state as text; any other input disappears. */
function inertInputs(html: string): string {
  if (!/<input\b/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  for (const input of Array.from(doc.body.querySelectorAll('input'))) {
    if (input.getAttribute('type') === 'checkbox') input.replaceWith(input.hasAttribute('checked') ? '☑' : '☐');
    else input.remove();
  }
  return doc.body.innerHTML;
}

export function sanitizeUntrustedHtml(purifier: HtmlPurifier, html: string): string {
  return blockRemoteImages(inertInputs(purifier.sanitize(html, FORBIDDEN)));
}
