import type { ChildProcess, spawn as nodeSpawn } from 'node:child_process';
import type { AwakeHold } from '../application/keep-awake-service';

interface Blocker {
  start(type: 'prevent-app-suspension'): number;
  stop(id: number): unknown;
  isStarted(id: number): boolean;
}

/** Lets the screen turn off and lock; only idle suspension is held back. */
export function electronHold(blocker: Blocker): AwakeHold {
  let id: number | null = null;
  return {
    start() {
      if (id === null || !blocker.isStarted(id)) id = blocker.start('prevent-app-suspension');
    },
    stop() {
      if (id !== null && blocker.isStarted(id)) blocker.stop(id);
      id = null;
    },
  };
}

// No double quotes: Windows argv quoting would mangle them on the way to PowerShell.
// 0x80000001 = ES_CONTINUOUS | ES_SYSTEM_REQUIRED, held while the thread waits for Devia to exit.
const windowsScript = (parentPid: number): string =>
  [
    '$q=[char]34',
    "$d='[DllImport(' + $q + 'kernel32.dll' + $q + ')] public static extern uint SetThreadExecutionState(uint f);'",
    '$t=Add-Type -Name Awake -Namespace Devia -MemberDefinition $d -PassThru',
    "$null=$t::SetThreadExecutionState([uint32]'0x80000001')",
    `Wait-Process -Id ${parentPid}`,
  ].join('; ');

export interface HelperHoldDeps {
  platform: NodeJS.Platform;
  parentPid: number;
  spawn: typeof nodeSpawn;
  warn: (message: string) => void;
}

/** The OS-level reinforcement of the Electron blocker. No-op outside Windows and Linux. */
export function helperHold(deps: HelperHoldDeps): AwakeHold {
  let child: ChildProcess | null = null;

  const launch = (): ChildProcess | null => {
    if (deps.platform === 'win32') {
      return deps.spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', windowsScript(deps.parentPid)],
        { stdio: 'ignore', windowsHide: true },
      );
    }
    if (deps.platform === 'linux') {
      // `cat` ends on stdin EOF, so the lock goes away even if Devia is killed.
      return deps.spawn(
        'systemd-inhibit',
        ['--what=idle:sleep', '--who=Devia', '--why=Devia is kept awake', '--mode=block', 'cat'],
        { stdio: ['pipe', 'ignore', 'ignore'] },
      );
    }
    return null;
  };

  const lost = (gone: ChildProcess, why: string): void => {
    if (child !== gone) return;
    child = null;
    deps.warn(`[keep-awake] OS helper stopped (${why}); only the Electron blocker is held`);
  };

  return {
    start() {
      if (child) return;
      try {
        const spawned = launch();
        if (!spawned) return;
        child = spawned;
        spawned.on('error', (err) => lost(spawned, err.message));
        spawned.on('exit', (code) => lost(spawned, `exit ${String(code)}`));
        spawned.stdin?.on('error', (err) => lost(spawned, err.message));
      } catch (err: unknown) {
        deps.warn(`[keep-awake] OS helper could not start: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    stop() {
      const current = child;
      child = null;
      if (!current) return;
      if (deps.platform === 'linux') current.stdin?.destroy();
      else current.kill();
    },
  };
}
