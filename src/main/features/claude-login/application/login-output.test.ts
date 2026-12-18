import { describe, expect, it } from 'vitest';
import { extractAuthUrl, redactLoginSecrets, stripTerminalEscapes } from './login-output';

const URL =
  'https://claude.com/cai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile&code_challenge=EWdXyRLmoWVzvQm1uSAmmdrHaZLCywmI7Clix3fNYzU&code_challenge_method=S256&state=idkbS86wTQCCXtY01Nzz0P0KzAtPm-Mua4Vc7QjZzx4';

// What `claude auth login` printed in the spike: OSC-8 hyperlink around a coloured copy of the URL.
const REAL_OUTPUT =
  'Opening browser to sign in…\n' +
  `If the browser didn't open, visit: \u001b]8;;${URL}\u0007\u001b[94m${URL}\u001b[39m\u001b]8;;\u0007\n` +
  'Paste code here if prompted > ';

describe('stripTerminalEscapes', () => {
  it('removes OSC-8 hyperlinks and colour codes but keeps the visible text', () => {
    const out = stripTerminalEscapes(REAL_OUTPUT);
    expect(out).not.toContain('\u001b');
    expect(out).not.toContain('\u0007');
    expect(out).toContain(`visit: ${URL}\n`);
  });

  it('also understands the ESC-backslash terminator of an OSC sequence', () => {
    expect(stripTerminalEscapes('a\u001b]8;;http://x\u001b\\b\u001b]8;;\u001b\\c')).toBe('abc');
  });
});

describe('extractAuthUrl', () => {
  it('returns the clean URL from the real CLI output', () => {
    expect(extractAuthUrl(REAL_OUTPUT)).toBe(URL);
  });

  it('returns null when no URL is present yet', () => {
    expect(extractAuthUrl('Opening browser to sign in…\n')).toBeNull();
  });

  it('waits for the end of the URL instead of returning one cut by the read boundary', () => {
    const cut = `visit: ${URL.slice(0, 60)}`;
    expect(extractAuthUrl(cut)).toBeNull();
    expect(extractAuthUrl(`${cut}${URL.slice(60)}`)).toBeNull();
    expect(extractAuthUrl(`${cut}${URL.slice(60)}\n`)).toBe(URL);
  });

  it('never returns a URL that is not an Anthropic authorize URL', () => {
    expect(extractAuthUrl('visit: https://evil.example/oauth/authorize?code=true')).toBeNull();
    expect(extractAuthUrl('visit: https://claude.com.evil.example/cai/oauth/authorize?code=true')).toBeNull();
  });
});

describe('redactLoginSecrets', () => {
  it('hides the authorize URL', () => {
    const out = redactLoginSecrets(REAL_OUTPUT);
    expect(out).not.toContain('code_challenge');
    expect(out).toContain('[oauth-url]');
  });

  it('hides a pasted code, both bare and in the code#state form', () => {
    expect(redactLoginSecrets('Paste code here if prompted > abcDEF1234567890xyzABCDEF')).not.toContain('abcDEF1234567890xyzABCDEF');
    expect(redactLoginSecrets('got aaaaaaaaaaaaaaaa#bbbbbbbbbbbbbbbb ok')).toBe('got [oauth-code] ok');
    expect(redactLoginSecrets('abcDEF1234567890xyzABCDEF')).toBe('[oauth-code]');
  });

  it('leaves unrelated text untouched', () => {
    expect(redactLoginSecrets('Opening browser to sign in…')).toBe('Opening browser to sign in…');
    expect(redactLoginSecrets('exit code 1')).toBe('exit code 1');
  });
});
