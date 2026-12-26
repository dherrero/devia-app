import { describe, it, expect } from 'vitest';
import { canonicalDeviaToolName } from './tool-name';
import { createGeminiEventStreamParser } from './gemini-event-stream';

describe('canonicalDeviaToolName', () => {
  it.each([
    ['mcp_devia-ui_devia_ask_user', 'mcp__devia-ui__devia_ask_user'],
    ['mcp_devia-memory_mem_search', 'mcp__devia-memory__mem_search'],
    ['devia-kanban_kanban_list', 'mcp__devia-kanban__kanban_list'],
    ['devia-code-graph-graph_node', 'mcp__devia-code-graph__graph_node'],
    ['mcp__devia-ui__devia_todo', 'mcp__devia-ui__devia_todo'],
    ['mcp_devia-code-mode_run_script', 'mcp__devia-code-mode__run_script'],
  ])('rewrites %s', (raw, canonical) => {
    expect(canonicalDeviaToolName(raw)).toBe(canonical);
  });

  it.each(['read_file', 'mcp_github_create_issue', 'devia-ui', 'mcp_devia-ui_'])('leaves %s alone', (raw) => {
    expect(canonicalDeviaToolName(raw)).toBe(raw);
  });
});

describe('gemini stream', () => {
  it('names Devia tools the way the chat knows them', () => {
    const names: string[] = [];
    const parser = createGeminiEventStreamParser((e) => {
      if (e.type === 'tool_use') names.push(e.name);
    });
    parser.feed(JSON.stringify({ type: 'tool_use', tool_name: 'mcp_devia-ui_devia_ask_user', tool_id: 't1', parameters: {} }) + '\n');
    expect(names).toEqual(['mcp__devia-ui__devia_ask_user']);
  });
});
