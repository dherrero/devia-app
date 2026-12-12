import { describe, expect, it } from 'vitest';
import { redactSecrets } from './redact-secrets';

describe('redactSecrets — Claude login URL', () => {
  it('hides the OAuth authorize URL printed by `claude auth login`', () => {
    const url = 'https://claude.com/cai/oauth/authorize?code=true&code_challenge=EWdXyRLmoWVzvQm1uSAmmdrHaZLCywmI7Clix3fNYzU&state=abc';
    const out = redactSecrets(`visit: ${url} then paste the code`);
    expect(out).toBe('visit: [oauth-url] then paste the code');
  });

  it('leaves an ordinary URL alone', () => {
    expect(redactSecrets('see https://claude.com/docs')).toBe('see https://claude.com/docs');
  });
});
