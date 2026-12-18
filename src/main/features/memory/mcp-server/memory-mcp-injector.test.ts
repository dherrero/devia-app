import { describe, expect, it } from 'vitest';

import { MemoryMcpInjector } from './memory-mcp-injector';

describe('MemoryMcpInjector approval flag (S-73)', () => {
  const flag = (cfg: ReturnType<MemoryMcpInjector['serverConfig']>): string | undefined => {
    const i = cfg.args.indexOf('--require-approval');
    return i >= 0 ? cfg.args[i + 1] : undefined;
  };

  it('asks for approval by default', () => {
    expect(flag(new MemoryMcpInjector(() => '/d').serverConfig('/p'))).toBe('1');
  });

  it('passes 0 only when the setting is off, and re-reads it on every call', () => {
    let on = false;
    const injector = new MemoryMcpInjector(() => '/d', () => on);
    expect(flag(injector.serverConfig('/p'))).toBe('0');
    on = true;
    expect(flag(injector.serverConfig('/p'))).toBe('1');
  });

  it('a throwing setting reader means approval is required', () => {
    const injector = new MemoryMcpInjector(() => '/d', () => { throw new Error('x'); });
    expect(flag(injector.serverConfig('/p'))).toBe('1');
  });
});
