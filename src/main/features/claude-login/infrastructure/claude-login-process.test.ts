import { describe, expect, it } from 'vitest';
import { parseAuthStatus, spawnLoginProcess } from './claude-login-process';

// A real child process standing in for the CLI: prints a line, then exits 0 only for the right code.
const SCRIPT = `
process.stdout.write('visit: https://claude.com/cai/oauth/authorize?code=true\\nPaste code here if prompted > ');
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  if (buf.includes('\\n')) process.exit(buf.trim() === 'good-code' ? 0 : 1);
});
`;
const scripted = () => spawnLoginProcess({ command: process.execPath, args: ['-e', SCRIPT] });

function collect(p: ReturnType<typeof spawnLoginProcess>) {
  const state = { out: '', exit: undefined as number | null | undefined };
  const exited = new Promise<void>((resolve) => p.onExit((c) => { state.exit = c; resolve(); }));
  p.onOutput((c) => { state.out += c; });
  return { state, exited };
}

const until = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
};

describe('spawnLoginProcess', () => {
  it('streams stdout, takes the code on stdin and reports the exit code', async () => {
    const p = scripted();
    const { state, exited } = collect(p);
    await until(() => state.out.includes('Paste code'));
    expect(state.out).toContain('oauth/authorize');
    p.write('good-code\n');
    await exited;
    expect(state.exit).toBe(0);
  });

  it('reports a non-zero exit for a wrong code', async () => {
    const p = scripted();
    const { state, exited } = collect(p);
    await until(() => state.out.includes('Paste code'));
    p.write('nope\n');
    await exited;
    expect(state.exit).toBe(1);
  });

  it('kill ends a process that is still waiting', async () => {
    const p = scripted();
    const { state, exited } = collect(p);
    await until(() => state.out.includes('Paste code'));
    p.kill();
    await exited;
    expect(state.exit === null || state.exit !== 0).toBe(true);
  });

  it('reports ENOENT through onError and then exits when the binary does not exist', async () => {
    const p = spawnLoginProcess({ command: 'definitely-not-a-real-binary-devia', args: [] });
    const codes: string[] = [];
    p.onError?.((c) => codes.push(c));
    const { exited } = collect(p);
    await exited;
    expect(codes).toEqual(['ENOENT']);
  });
});

describe('parseAuthStatus', () => {
  it('reads loggedIn and email from the JSON of `claude auth status`', () => {
    expect(parseAuthStatus('{"loggedIn":true,"email":"a@b.c","authMethod":"claude.ai"}')).toEqual({ loggedIn: true, email: 'a@b.c' });
  });

  it('reads loggedIn false without an email', () => {
    expect(parseAuthStatus('{"loggedIn":false}')).toEqual({ loggedIn: false });
  });

  it('treats unreadable output as logged out', () => {
    expect(parseAuthStatus('not json')).toEqual({ loggedIn: false });
    expect(parseAuthStatus('')).toEqual({ loggedIn: false });
  });
});
