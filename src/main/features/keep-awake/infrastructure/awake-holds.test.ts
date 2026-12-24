import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { electronHold, helperHold } from './awake-holds';

function fakeChild() {
  return Object.assign(new EventEmitter(), {
    kill: vi.fn(),
    stdin: Object.assign(new EventEmitter(), { destroy: vi.fn() }),
  });
}

function setup(platform: NodeJS.Platform) {
  const children: ReturnType<typeof fakeChild>[] = [];
  const spawn = vi.fn(() => {
    const child = fakeChild();
    children.push(child);
    return child;
  });
  const warn = vi.fn();
  const hold = helperHold({ platform, parentPid: 4242, spawn: spawn as never, warn });
  return { hold, spawn, warn, children };
}

describe('helperHold', () => {
  it('on Windows asks for the system to stay up and dies with Devia', () => {
    const { hold, spawn } = setup('win32');
    hold.start();
    const [command, args, options] = spawn.mock.calls[0] as unknown as [string, string[], unknown];
    expect(command).toBe('powershell.exe');
    expect(args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command']);
    expect(args[3]).toContain('SetThreadExecutionState');
    expect(args[3]).toContain("[uint32]'0x80000001'");
    expect(args[3]).toContain('Wait-Process -Id 4242');
    expect(args[3]).not.toContain('"');
    expect(options).toEqual({ stdio: 'ignore', windowsHide: true });
  });

  it('on Linux takes a systemd inhibitor released by closing stdin', () => {
    const { hold, spawn, children } = setup('linux');
    hold.start();
    expect(spawn).toHaveBeenCalledWith(
      'systemd-inhibit',
      ['--what=idle:sleep', '--who=Devia', '--why=Devia is kept awake', '--mode=block', 'cat'],
      { stdio: ['pipe', 'ignore', 'ignore'] },
    );
    hold.stop();
    expect(children[0]!.stdin.destroy).toHaveBeenCalled();
  });

  it('kills the Windows helper on stop', () => {
    const { hold, children } = setup('win32');
    hold.start();
    hold.stop();
    expect(children[0]!.kill).toHaveBeenCalled();
  });

  it('spawns nothing on macOS', () => {
    const { hold, spawn } = setup('darwin');
    hold.start();
    hold.stop();
    expect(spawn).not.toHaveBeenCalled();
  });

  it('spawns once while the helper lives, and again after it exits', () => {
    const { hold, spawn, warn, children } = setup('linux');
    hold.start();
    hold.start();
    expect(spawn).toHaveBeenCalledTimes(1);
    children[0]!.emit('exit', 1);
    expect(warn).toHaveBeenCalledTimes(1);
    hold.start();
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('does not warn when it stopped the helper itself', () => {
    const { hold, warn, children } = setup('win32');
    hold.start();
    hold.stop();
    children[0]!.emit('exit', null);
    expect(warn).not.toHaveBeenCalled();
  });

  it('survives a missing command', () => {
    const { hold, warn, children } = setup('linux');
    hold.start();
    expect(() => children[0]!.emit('error', Object.assign(new Error('missing'), { code: 'ENOENT' }))).not.toThrow();
    expect(() => children[0]!.stdin.emit('error', new Error('EPIPE'))).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });

  it('survives a spawn that throws', () => {
    const warn = vi.fn();
    const hold = helperHold({
      platform: 'win32',
      parentPid: 1,
      spawn: (() => { throw new Error('blocked'); }) as never,
      warn,
    });
    expect(() => hold.start()).not.toThrow();
    expect(warn).toHaveBeenCalled();
  });
});

describe('electronHold', () => {
  it('holds one app-suspension blocker and releases it', () => {
    const started = new Set<number>();
    const blocker = {
      start: vi.fn(() => { started.add(7); return 7; }),
      stop: vi.fn((id: number) => { started.delete(id); return true; }),
      isStarted: (id: number) => started.has(id),
    };
    const hold = electronHold(blocker);
    hold.start();
    hold.start();
    expect(blocker.start).toHaveBeenCalledExactlyOnceWith('prevent-app-suspension');
    hold.stop();
    hold.stop();
    expect(blocker.stop).toHaveBeenCalledExactlyOnceWith(7);
  });
});
