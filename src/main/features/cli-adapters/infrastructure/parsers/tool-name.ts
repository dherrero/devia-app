/** Devia's bundled MCP servers: hyphenated ids, so a `<id><separator>` prefix is unambiguous. */
const DEVIA_TOOL = /^(?:mcp_)?(devia-(?:ui|memory|kanban|code-graph|code-mode))[_./-](.+)$/;

/**
 * Each CLI spells an MCP tool its own way (Gemini: `mcp_devia-ui_devia_ask_user`).
 * The chat recognises `mcp__<server>__<tool>`, so Devia's own tools are rewritten
 * to it; anything else is left as the CLI named it.
 */
export function canonicalDeviaToolName(name: string): string {
  const match = DEVIA_TOOL.exec(name);
  return match ? `mcp__${match[1]}__${match[2]}` : name;
}
