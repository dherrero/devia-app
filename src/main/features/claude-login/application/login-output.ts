/* eslint-disable no-control-regex -- matching ESC/BEL is the point: the CLI wraps its URL in terminal escape sequences */
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

// Anchored to Anthropic's own hosts: the URL is forwarded to a chat, so never relay an arbitrary one.
const AUTH_URL = /https:\/\/(?:claude\.com\/cai|claude\.ai)\/oauth\/authorize\?[^\s\u001b\u0007]+/;
const AUTH_URL_GLOBAL = new RegExp(AUTH_URL.source, 'g');
const CODE_WITH_STATE = /\b[A-Za-z0-9_-]{10,}#[A-Za-z0-9_-]{10,}\b/g;
const BARE_CODE = /(^|>\s*)[A-Za-z0-9_-]{20,}\s*$/gm;

/** The CLI wraps its URL in an OSC-8 hyperlink and colours it; the visible copy is what survives. */
export function stripTerminalEscapes(text: string): string {
  return text.replace(OSC, '').replace(CSI, '');
}

export function extractAuthUrl(text: string): string | null {
  return AUTH_URL.exec(stripTerminalEscapes(text))?.[0] ?? null;
}

export function redactLoginSecrets(text: string): string {
  return stripTerminalEscapes(text)
    .replace(AUTH_URL_GLOBAL, '[oauth-url]')
    .replace(CODE_WITH_STATE, '[oauth-code]')
    .replace(BARE_CODE, '$1[oauth-code]');
}
