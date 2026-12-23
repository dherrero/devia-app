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
  /** Module-private top-level declaration; only returned with `includeInternal`. */
  internal?: boolean;
}

export interface ExportsOptions {
  /** Also list top-level declarations that are not exported (marked `internal`). */
  includeInternal?: boolean;
}

const DECLARATION_KINDS: ReadonlySet<NodeKind> = new Set<NodeKind>([
  'function',
  'class',
  'interface',
  'enum',
  'type_alias',
  'variable',
  'constant',
  'namespace',
  'component',
]);

/**
 * What a file exports: its exported top-level declarations plus its re-exports
 * (`export { X } from`, `export type { X } from`, `export * from`), ordered by line.
 * With `includeInternal`, module-private top-level declarations are listed too.
 * Undefined when the file is not indexed.
 */
export function getExports(db: GraphQueries, filePath: string, opts: ExportsOptions = {}): ExportedSymbol[] | undefined {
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
    if (n.qualifiedName !== n.name) continue;
    if (!n.isExported && !(opts.includeInternal === true && DECLARATION_KINDS.has(n.kind))) continue;
    const item: ExportedSymbol = { name: n.name, kind: n.kind, line: n.startLine };
    if (!n.isExported) item.internal = true;
    if (n.signature) item.signature = n.signature;
    out.set(`${n.name}\0decl`, item);
  }
  return [...out.values()].sort((a, b) => a.line - b.line || (a.name < b.name ? -1 : 1));
}
