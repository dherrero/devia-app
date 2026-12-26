import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as pty from 'node-pty';
import { PtyManager } from './pty-manager';

vi.mock('node-pty', () => ({ spawn: vi.fn() }));

interface FakeChild {
  pid: number;
  emit(data: string): void;
  end(): void;
}

function fakeChild(pid: number): FakeChild {
  let data: (d: string) => void = () => undefined;
  let exit: (e: { exitCode: number }) => void = () => undefined;
  const child = {
    pid,
    onData: (cb: typeof data) => { data = cb; },
    onExit: (cb: typeof exit) => { exit = cb; },
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    emit: (d: string) => data(d),
    end: () => exit({ exitCode: 0 }),
  };
  vi.mocked(pty.spawn).mockReturnValueOnce(child as unknown as pty.IPty);
  return child;
}

const hooks = { onData: vi.fn(), onExit: vi.fn() };
const config = { get: () => ({ workspaceRoot: '' }) } as never;

describe('PtyManager', () => {
  beforeEach(() => vi.mocked(pty.spawn).mockReset());

  it('hands a reattaching panel what the shell already printed, up to a limit', () => {
    const manager = new PtyManager(config);
    const child = fakeChild(1);
    expect(manager.start('p', {}, hooks).scrollback).toBeUndefined();
    child.emit('hello\n');
    expect(manager.start('p', {}, hooks)).toMatchObject({ reused: true, scrollback: 'hello\n' });

    child.emit('x'.repeat(300_000));
    child.emit('end');
    const { scrollback } = manager.start('p', {}, hooks);
    expect(scrollback!.length).toBeLessThanOrEqual(200_000);
    expect(scrollback!.endsWith('end')).toBe(true);
  });

  it('the late exit of a stopped shell does not forget its replacement', () => {
    const manager = new PtyManager(config);
    const old = fakeChild(1);
    manager.start('p', {}, hooks);
    manager.stop('p');
    fakeChild(2);
    manager.start('p', {}, hooks);

    old.end();

    expect(manager.start('p', {}, hooks)).toMatchObject({ reused: true, pid: 2 });
  });

  it.each([
    ['darwin', ['-l']],
    ['linux', []],
  ])('on %s spawns the shell with %j', (platform, args) => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform as NodeJS.Platform);
    fakeChild(1);
    new PtyManager(config).start('p', {}, hooks);
    expect(vi.mocked(pty.spawn).mock.calls[0]![1]).toEqual(args);
    vi.restoreAllMocks();
  });
});
