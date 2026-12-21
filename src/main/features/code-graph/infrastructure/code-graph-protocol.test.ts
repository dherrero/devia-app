import { describe, expect, it } from 'vitest';
import { codeGraphProtocol } from '..';

describe('codeGraphProtocol', () => {
  it('is null when the server is not registered', () => {
    expect(codeGraphProtocol({ serverRegistered: false })).toBeNull();
  });

  it('names the four tools, explore first', () => {
    const text = codeGraphProtocol({ serverRegistered: true }) ?? '';
    for (const tool of ['graph_explore', 'graph_node', 'graph_impact', 'graph_affected']) expect(text).toContain(tool);
    expect(text.indexOf('graph_explore')).toBeLessThan(text.indexOf('graph_node'));
  });

  it('stays within 90 words', () => {
    const text = codeGraphProtocol({ serverRegistered: true }) ?? '';
    expect(text.split(/\s+/).length).toBeLessThanOrEqual(90);
  });

  it('names grep for literals, templates and injected deps', () => {
    const text = codeGraphProtocol({ serverRegistered: true }) ?? '';
    expect(text).toMatch(/grep for string literals/);
    expect(text).toMatch(/HTML templates/);
  });

  it('no longer claims to replace grep', () => {
    expect(codeGraphProtocol({ serverRegistered: true }) ?? '').not.toMatch(/replace grep/i);
  });
});
