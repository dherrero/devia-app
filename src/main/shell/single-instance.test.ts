import { describe, it, expect, vi } from 'vitest';
import { claimSingleInstance, type SingleInstanceApp } from './single-instance';
import { deviaDirName } from '../shared/devia-dir';

function fakeApp(gotLock: boolean) {
  const order: string[] = [];
  let onSecond: (() => void) | null = null;
  const app: SingleInstanceApp = {
    getPath: () => '/data/devia-app',
    setPath: (_name, value) => { order.push(`setPath:${value}`); },
    requestSingleInstanceLock: () => { order.push('lock'); return gotLock; },
    on: (_event, cb) => { onSecond = cb; },
    quit: () => { order.push('quit'); },
  };
  return { app, order, secondInstance: () => onSecond?.() };
}

describe('claimSingleInstance (Z4-3)', () => {
  it('quits when another instance already holds the lock', () => {
    const { app, order } = fakeApp(false);
    expect(claimSingleInstance(app, () => null, false)).toBe(false);
    expect(order).toEqual(['lock', 'quit']);
  });

  it('restores and focuses the window when a second instance starts', () => {
    const { app, secondInstance } = fakeApp(true);
    const win = { isMinimized: () => true, restore: vi.fn(), show: vi.fn(), focus: vi.fn() };
    expect(claimSingleInstance(app, () => win, false)).toBe(true);
    secondInstance();
    expect(win.restore).toHaveBeenCalled();
    expect(win.focus).toHaveBeenCalled();
  });

  it('gives a dev build its own userData before asking for the lock', () => {
    const { app, order } = fakeApp(true);
    claimSingleInstance(app, () => null, true);
    expect(order).toEqual(['setPath:/data/devia-app-dev', 'lock']);
  });
});

describe('deviaDirName', () => {
  it('separates the data of a dev build from the installed app', () => {
    expect(deviaDirName(['electron', '.'])).toBe('.devia-app');
    expect(deviaDirName(['electron', '.', '--dev'])).toBe('.devia-app-dev');
  });
});
