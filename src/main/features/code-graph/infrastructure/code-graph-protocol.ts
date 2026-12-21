const PROTOCOL = [
  'Code graph: this project has a live code graph.',
  'Start with `graph_explore` (exact symbol names), then `graph_node`, `graph_impact`, `graph_affected`.',
  'Use them for: which tests to run after a change (graph_affected), which files import a module or depend on a symbol (graph_impact), and who calls what (graph_callers/graph_callees).',
  'Use grep for string literals and IPC channel names, HTML templates, and calls through injected objects (this.deps.x.y()): a missing caller there is a graph gap.',
  'The graph updates itself after your edits.',
  'Consult `graph_impact` and `graph_affected` BEFORE changing a public signature.',
].join(' ');

/** Brief prompt guidance, only when THIS run was handed the graph server. */
export function codeGraphProtocol(args: { serverRegistered: boolean }): string | null {
  return args.serverRegistered ? PROTOCOL : null;
}
