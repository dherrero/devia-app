import type { NodeKind } from '../../../../../shared/domain/code-graph';
import type { GraphQueries } from '../db/queries';
import { reexportTarget } from './symbol-lookup';

export interface ExportedSymbol {
  name: string;
  kind: NodeKind;
  line: number;
  signature?: string;
  /** Module specifier a re-export comes from (`./svc`); absent for declarations. */
  reexportedFrom?: string;
}

/**
 * What a file exports: its exported top-level declarations plus its re-exports
 * (`export { X } from`, `export type { X } from`, `export * from`), ordered by line.
 * Undefined when the file is not indexed.
 */
export function getExports(db: GraphQueries, filePath: string): ExportedSymbol[] | undefined {
  const nodes = db.nodesInFile(filePath);
  if (!nodes.some((n) => n.kind === 'file')) return undefined;
  const out = new Map<string, ExportedSymbol>();
  for (const n of nodes) {
    if (n.kind === 'file' || n.kind === 'import') continue;
    if (n.kind === 'export') {
      const source = n.metadata?.['source'];
      if (typeof source !== 'string') continue; // `export { local }`: the declaration itself is listed
      const target = reexportTarget(db, n);
      const item: ExportedSymbol = { name: n.name, kind: target?.kind ?? 'export', line: n.startLine, reexportedFrom: source };
      if (target?.signature) item.signature = target.signature;
      out.set(`${n.name}\0re`, item);
      continue;
    }
    if (!n.isExported || n.qualifiedName !== n.name) continue;
    const item: ExportedSymbol = { name: n.name, kind: n.kind, line: n.startLine };
    if (n.signature) item.signature = n.signature;
    out.set(`${n.name}\0decl`, item);
  }
  return [...out.values()].sort((a, b) => a.line - b.line || (a.name < b.name ? -1 : 1));
}
