/**
 * Best-effort redaction of secret-looking text before it is STORED or SHOWN (kanban,
 * thread, IPC, the controller). Not a classifier: raw logs are not redacted.
 * Each pattern is bounded so a pathological line cannot stall the main process.
 */
const NAME = '(?:key|token|secret|password|passwd|credential)';
/** A verdict word ("secrets: OK", "secrets: ISSUE ...") is not a secret value. */
const NOT_VERDICT = '(?!(?:OK|ISSUE)\\b)';
const REDACTIONS: ReadonlyArray<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted private key]'],
  [/https:\/\/(?:claude\.com\/cai|claude\.ai)\/oauth\/authorize\?\S+/g, '[oauth-url]'],
  [/\b(Authorization|Proxy-Authorization|Cookie|Set-Cookie)\s*:[^\n]*/gi, '$1: [redacted]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)([^\s/:@]+):([^\s/@]+)@/gi, '$1$2:[redacted]@'],
  [new RegExp(`(--?[A-Za-z-]{0,40}${NAME}[A-Za-z-]{0,40})(\\s+|=)(?!--)("[^"]*"|'[^']*'|\\S+)`, 'gi'), '$1$2[redacted]'],
  [new RegExp(`(["']?[A-Za-z0-9_.-]{0,40}${NAME}[A-Za-z0-9_.-]{0,40}["']?\\s*[:=]\\s*)${NOT_VERDICT}("[^"]*"|'[^']*'|\\S+)`, 'gi'), '$1[redacted]'],
  [
    /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g,
    '[redacted]',
  ],
];

/** Best effort over the text we STORE (tail, thread, IPC). The raw log is not redacted. */
export function redactSecrets(text: string): string {
  return REDACTIONS.reduce((acc, [re, to]) => acc.replace(re, to), text);
}
