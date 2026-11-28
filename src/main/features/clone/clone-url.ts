/**
 * Validation of the repository URL handed to `git clone` (T-687).
 *
 * The URL comes from the user (often pasted from a web page or chat) and is
 * passed to a subprocess, so it must never be read by git as an option
 * (`--upload-pack=…`, `-c x=y`) nor select a command-running transport
 * (`ext::…`) or a local path. Only remote https/ssh/git forms are accepted.
 */

// Every component that git or ssh may read as an option starts with a letter or digit: userinfo,
// host. A '-' there would turn `ssh://-oProxyCommand=…@host/x` into an ssh option.
const SCHEME_URL_RE = /^(https|ssh|git):\/\/(?:[A-Za-z0-9][^\s/@]*@)?[A-Za-z0-9][A-Za-z0-9.-]*(:\d+)?\/\S+$/i;
/** scp-like syntax: user@host:path/to/repo.git */
const SCP_LIKE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:(?!\/\/)[^\s:][^\s]*$/;
// eslint-disable-next-line no-control-regex
const CONTROL_OR_SPACE_RE = /[\u0000- \u007f]/;

/** Returns an error message when the URL is not safe to clone, else null. */
export function cloneUrlError(url: string): string | null {
  if (!url) return 'La URL del repositorio es obligatoria';
  if (url.startsWith('-')) return 'URL de repositorio inválida (no puede empezar por "-")';
  if (CONTROL_OR_SPACE_RE.test(url)) return 'URL de repositorio inválida (espacios o caracteres de control)';
  if (SCHEME_URL_RE.test(url) || SCP_LIKE_RE.test(url)) return null;
  return 'URL de repositorio no admitida: usa https://, ssh:// o git@host:ruta';
}
