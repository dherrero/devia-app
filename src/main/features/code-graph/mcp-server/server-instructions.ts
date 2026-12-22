/**
 * Sent once in the MCP `initialize` response; the single source of tool guidance
 * (the agent prompt block only names the tools). Keep it under 170 words.
 */
export const SERVER_INSTRUCTIONS =
  'devia-code-graph is a pre-built graph of every symbol, call and import in this project. ' +
  'Use it for structure, flow and impact: tests to run after a change, importers of a module, callers of a symbol. ' +
  'Use graph_text for string literals, IPC channel names and HTML templates. A missing caller can be a graph gap, not proof of none. ' +
  'Start with graph_explore and a bag of exact symbol names (also Class.method or file.ts#name): ' +
  'one call returns their source and the call path between them. ' +
  'Use graph_node for one symbol, graph_exports to list a file exports, graph_callers/graph_callees for call chains, graph_files with sort importers for the most-imported modules, and graph_search when you only know part of a name. ' +
  'Before changing a public signature or moving code, run graph_impact (which files to edit) or graph_affected (which files and tests a change reaches). ' +
  'The graph updates itself after your edits. ' +
  'If a tool says the project is not indexed or graph access is disabled, use your normal tools.';
