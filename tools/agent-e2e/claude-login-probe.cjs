#!/usr/bin/env node
/**
 * Manual probe for S-80 (renew the Claude Code login from Devia). NEVER run in CI.
 *
 * Question it answers: does `claude auth login --claudeai` accept the pasted code on a
 * plain stdin PIPE (no TTY), or does it need a pseudo-terminal?
 *
 * It performs a REAL re-login with the account that is signed in: it only refreshes the
 * credentials. You open the printed URL, authorise, and paste the code when asked.
 *
 *   node tools/agent-e2e/claude-login-probe.cjs          # plain pipes
 *   ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron tools/agent-e2e/claude-login-probe.cjs --pty
 *     (node-pty is built for Electron's ABI, so --pty must run under electron-as-node)
 */
const { spawn, execFileSync } = require('node:child_process');
const readline = require('node:readline');

const usePty = process.argv.includes('--pty');
const OSC = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const CSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const URL_RE = /https:\/\/(?:claude\.com\/cai|claude\.ai)\/oauth\/authorize\?[^\s\u001b\u0007]+/;
const clean = (t) => t.replace(OSC, '').replace(CSI, '');

const env = { ...process.env, BROWSER: '/usr/bin/true' };
const args = ['auth', 'login', '--claudeai'];
let buffer = '';
let urlShown = false;
let write;
let kill;
let onExit;

const exited = new Promise((resolve) => {
  onExit = resolve;
});

function onData(chunk) {
  const text = clean(String(chunk));
  process.stdout.write(`[cli] ${text.replace(/\n/g, '\n[cli] ')}\n`);
  buffer += text;
  const url = URL_RE.exec(buffer)?.[0];
  if (url && !urlShown) {
    urlShown = true;
    console.log(`\nURL: ${url}\n`);
    askCode();
  }
}

if (usePty) {
  const pty = require('node-pty');
  const child = pty.spawn('claude', args, { name: 'xterm-256color', cols: 200, rows: 30, env });
  child.onData(onData);
  child.onExit(({ exitCode }) => onExit(exitCode));
  write = (data) => child.write(data);
  kill = () => child.kill();
} else {
  const child = spawn('claude', args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code) => onExit(code));
  write = (data) => child.stdin.write(data);
  kill = () => child.kill();
}

function askCode() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question('Código: ', (code) => {
    rl.close();
    console.log(`(mode: ${usePty ? 'pty' : 'pipe'}) writing the code to the CLI…`);
    write(`${code.trim()}${usePty ? '\r' : '\n'}`);
  });
}

const timer = setTimeout(() => {
  console.log('\nVERDICT: HANG — no exit within 10 minutes; killing the process.');
  kill();
}, 10 * 60 * 1000);

exited.then((code) => {
  clearTimeout(timer);
  console.log(`\nprocess exit code: ${code}`);
  let loggedIn = 'unknown';
  try {
    loggedIn = String(JSON.parse(execFileSync('claude', ['auth', 'status'], { encoding: 'utf8' })).loggedIn);
  } catch (err) {
    loggedIn = `status failed: ${err.message}`;
  }
  console.log(`claude auth status → loggedIn: ${loggedIn}`);
  console.log(
    `VERDICT: ${code === 0 && loggedIn === 'true' ? (usePty ? 'PTY_NEEDED (pty worked)' : 'PIPE_OK') : 'FAILED in this mode — if pipe, retry with --pty'}`,
  );
  process.exit(0);
});
