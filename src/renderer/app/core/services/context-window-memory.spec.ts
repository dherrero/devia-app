import { describe, it, expect, beforeEach } from 'vitest';
import { loadContextWindows, recallContextWindow, rememberContextWindow } from './context-window-memory';
import { SYNTHETIC_MODEL } from '../../../../shared/domain/model-name';

const MODEL = 'claude-sonnet-5-6';

describe('context window memory (S-123)', () => {
  beforeEach(() => localStorage.clear());

  it('remembers the window per agent and model across reloads', () => {
    const known = rememberContextWindow({}, 'claude', MODEL, 1_000_000);
    expect(recallContextWindow(known, 'claude', MODEL)).toBe(1_000_000);
    expect(recallContextWindow(loadContextWindows(), 'claude', MODEL)).toBe(1_000_000);
  });

  it('is not inherited by another agent', () => {
    const known = rememberContextWindow({}, 'claude', MODEL, 1_000_000);
    expect(recallContextWindow(known, 'pi', MODEL)).toBeNull();
  });

  it('keeps the last reported value', () => {
    const first = rememberContextWindow({}, 'claude', MODEL, 200_000);
    const last = rememberContextWindow(first, 'claude', MODEL, 1_000_000);
    expect(recallContextWindow(last, 'claude', MODEL)).toBe(1_000_000);
    expect(rememberContextWindow(last, 'claude', MODEL, 1_000_000)).toBe(last);
  });

  it('ignores a missing agent or model, a synthetic model and a non-positive window', () => {
    const known = {};
    expect(rememberContextWindow(known, undefined, MODEL, 1)).toBe(known);
    expect(rememberContextWindow(known, 'claude', undefined, 1)).toBe(known);
    expect(rememberContextWindow(known, 'claude', SYNTHETIC_MODEL, 1)).toBe(known);
    expect(rememberContextWindow(known, 'claude', MODEL, 0)).toBe(known);
    expect(recallContextWindow(known, 'claude', null)).toBeNull();
  });

  it('ignores corrupt storage and invalid values', () => {
    localStorage.setItem('devia.contextWindows', 'x{');
    expect(loadContextWindows()).toEqual({});
    localStorage.setItem('devia.contextWindows', 'null');
    expect(loadContextWindows()).toEqual({});
    localStorage.setItem('devia.contextWindows', '{"a:b":"9","c:d":-1,"e:f":5}');
    expect(loadContextWindows()).toEqual({ 'e:f': 5 });
  });
});
