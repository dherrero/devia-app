import { describe, expect, it } from 'vitest';

import { MemoryMcpInjector } from './memory-mcp-injector';

describe('MemoryMcpInjector', () => {
  it('describes the bundled server without any approval flag (S-95)', () => {
    const cfg = new MemoryMcpInjector(() => '/d').serverConfig('/p', 'codex');
    expect(cfg.id).toBe('devia-memory');
    expect(cfg.args).toEqual(expect.arrayContaining(['--devia-dir', '/d', '--project', '/p']));
    expect(cfg.args).not.toContain('--require-approval');
    expect(cfg.env).toMatchObject({ ELECTRON_RUN_AS_NODE: '1', DEVIA_ACTIVE_AGENT_ID: 'codex' });
    expect(cfg.enabled).toBe(true);
  });
});
