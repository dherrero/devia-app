import { describe, expect, it } from 'vitest';
import { cloneUrlError } from './clone-url';

describe('cloneUrlError', () => {
  it.each([
    '--upload-pack=touch /tmp/pwned',
    '--upload-pack=touch',
    '-c x=y',
    '-cx=y',
    'ext::sh -c touch /tmp/pwned',
    'ext::sh',
    'file:///etc/passwd',
    '/tmp/some/repo',
    './repo',
    '../repo',
    'https://example.com/a b.git',
    'https://example.com/a.git\n--upload-pack=x',
    'git@host:--upload-pack=x y',
    'fd::17',
    'ssh://-oProxyCommand=id;x/y',
    'ssh://-oProxyCommand=id@host/repo.git',
    'ssh://git@-oProxyCommand=x/repo.git',
    '-oProxyCommand=id@host:repo',
    'git@-host:repo',
    '',
  ])('rejects %j', (url) => {
    expect(cloneUrlError(url)).not.toBeNull();
  });

  it.each([
    'https://github.com/dherrero/devia-app.git',
    'https://user@host.example:8443/org/repo',
    'ssh://git@github.com/org/repo.git',
    'git://example.com/org/repo.git',
    'git@github.com:org/repo.git',
  ])('accepts %s', (url) => {
    expect(cloneUrlError(url)).toBeNull();
  });
});
